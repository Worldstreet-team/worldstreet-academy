import "server-only"

import { Error as MongooseError, Types } from "mongoose"
import connectDB from "@/lib/db"
import { User, type IUser } from "@/lib/db/models"
import { adminLevelOf, type AdminLevel } from "@/lib/admin-levels"
import { referralCookieCode, referralOwner } from "@/lib/referrals"
import { claimWaitingGrants } from "@/lib/access-grants"
import { claimFacultyInvites } from "@/lib/faculty-invites"
import type { AuthUser } from "./types"

/**
 * Who invited this person, from the `wsa_ref` cookie the middleware set when
 * they arrived through someone's link (owner, 2026-10-05): the code's owner,
 * unless that is `selfId`. Null when there's no usable code. Never throws —
 * signing in must not depend on it.
 */
async function invitedByLink(selfId: string | null): Promise<IUser["referredBy"]> {
  try {
    const code = await referralCookieCode()
    if (!code) return null
    const owner = await referralOwner(code)
    if (!owner || owner.id === selfId) return null
    return { text: code, at: new Date(), code, userId: new Types.ObjectId(owner.id) }
  } catch (err) {
    console.error("[Referrals] couldn't read who invited this user:", err)
    return null
  }
}

/** Saves the link's inviter on an account with no answer yet — first answer wins. */
async function attributeExisting(user: { _id: Types.ObjectId; referredBy?: IUser["referredBy"] }) {
  if (user.referredBy) return
  const referredBy = await invitedByLink(user._id.toString())
  if (!referredBy) return
  await User.updateOne({ _id: user._id, referredBy: null }, { $set: { referredBy } }).catch((err) =>
    console.error("[Referrals] couldn't save who invited this user:", err)
  )
}

/**
 * Map auth service role to our DB role
 */
function mapRole(authRole: string): "USER" | "INSTRUCTOR" | "ADMIN" {
  switch (authRole.toLowerCase()) {
    case "admin":
      return "ADMIN"
    case "instructor":
      return "INSTRUCTOR"
    default:
      return "USER"
  }
}

/**
 * Generate a unique username from email
 */
function generateUsername(email: string): string {
  const base = email.split("@")[0].replace(/[^a-zA-Z0-9]/g, "")
  const random = Math.random().toString(36).substring(2, 6)
  return `${base}${random}`.toLowerCase()
}

/**
 * Generate a default avatar URL using DiceBear API
 */
function generateDefaultAvatarUrl(seed: string): string {
  const encoded = encodeURIComponent(seed)
  return `https://api.dicebear.com/9.x/notionists/svg?seed=${encoded}&backgroundColor=c0aede,d1d4f9,b6e3f4,ffd5dc,ffdfbf&backgroundType=gradientLinear`
}

export type LocalUser = {
  id: string
  authUserId: string
  email: string
  username: string
  firstName: string
  lastName: string
  bio: string | null
  avatarUrl: string | null
  signatureUrl: string | null
  role: "USER" | "INSTRUCTOR" | "ADMIN"
  adminLevel: AdminLevel
  /** Has a faculty admin page (/dashboard/faculty): a super admin gave them programs to oversee. */
  isFacultyAdmin: boolean
  instructorStatus: "none" | "applied" | "interview" | "approved" | "rejected"
  verified: boolean
  walletBalance: number
  hasOnboarded: boolean
  preferredLanguage: string | null
  createdAt: string
  updatedAt: string
}

/**
 * Sync user from auth service to local MongoDB
 * - Creates user if doesn't exist
 * - Updates basic info if exists (only with valid data from login, not JWT decode)
 * Returns the local user with MongoDB _id
 */
export async function syncUserToLocal(authUser: AuthUser, updateNames = true): Promise<LocalUser> {
  try {
    return await syncOnce(authUser, updateNames)
  } catch (err) {
    // A page's parallel first requests load the same row: the first save wins
    // and the rest fail on its old version (or on the unique email when both
    // create it). One more pass reads the row that was just written.
    if (!(err instanceof MongooseError.VersionError) && (err as { code?: unknown })?.code !== 11000) throw err
    return await syncOnce(authUser, updateNames)
  }
}

async function syncOnce(authUser: AuthUser, updateNames: boolean): Promise<LocalUser> {
  await connectDB()

  // Resolve by primary id OR a previously linked one (mobile/dev Clerk
  // instances mint different ids for the same human — the Go backend has
  // always resolved both; the web now matches it).
  let user = await User.findOne({
    $or: [{ authUserId: authUser.userId }, { linkedAuthIds: authUser.userId }],
  })

  if (!user) {
    // Also check by email (in case user was created before auth sync)
    user = await User.findOne({ email: authUser.email.toLowerCase() })

    // Link only an address the person proved they own (2026-11-12): a Clerk
    // account holding someone else's address unverified must not take over that
    // person's Academy account — their programs, balance, or an admin role.
    // Creating a second account isn't possible either (the email is unique), so
    // the sign-in stops here until they verify the address on WorldStreet.
    if (user && !authUser.isVerified) {
      throw new Error("[Auth] not linking an unverified email to an existing account")
    }

    if (user) {
      // Same human, different Clerk identity (e.g. signing in against the dev
      // instance, or the mobile app's instance). LINK it — never overwrite the
      // primary authUserId: that id is the wallet subject and the production
      // login key, and clobbering it orphans both.
      if (user.authUserId && user.authUserId !== authUser.userId) {
        if (!user.linkedAuthIds?.includes(authUser.userId)) {
          user.linkedAuthIds = [...(user.linkedAuthIds ?? []), authUser.userId]
        }
      } else if (!user.authUserId) {
        user.authUserId = authUser.userId
      }
      // Only update names if provided from API (not fallbacks)
      if (authUser.firstName && authUser.firstName.length > 0) {
        user.firstName = authUser.firstName
      }
      if (authUser.lastName && authUser.lastName.length > 0) {
        user.lastName = authUser.lastName
      }
      user.verified = authUser.isVerified
      // Role is NOT taken from Clerk for an existing account — the database is
      // authoritative (roles are granted in the admin console). Only ever
      // upgrade a USER to INSTRUCTOR, never demote. Admins are granted only by a
      // super admin or scripts/grant-admin.mjs (D32), so an "admin" claim on an
      // existing account is ignored: a removed admin whose Clerk metadata is
      // stale must not get ADMIN back when a new Clerk id links by email.
      if (mapRole(authUser.role) === "INSTRUCTOR" && user.role === "USER") {
        user.role = "INSTRUCTOR"
      }
      // Backfill avatar for existing users without one
      if (!user.avatarUrl) {
        user.avatarUrl = generateDefaultAvatarUrl(`${user.firstName} ${user.lastName}`.trim())
      }
      await user.save()
      await attributeExisting(user)
    } else {
      // Create new user
      const emailPrefix = authUser.email.split("@")[0]
      const username = generateUsername(authUser.email)
      const firstName = authUser.firstName || emailPrefix || "User"
      const lastName = authUser.lastName || ""
      const avatarUrl = generateDefaultAvatarUrl(`${firstName} ${lastName}`.trim())
      // A new account can't own a code yet, so any link's owner is someone else.
      const referredBy = await invitedByLink(null)

      user = await User.create({
        authUserId: authUser.userId,
        email: authUser.email.toLowerCase(),
        username,
        firstName,
        lastName,
        avatarUrl,
        role: mapRole(authUser.role),
        verified: authUser.isVerified,
        referredBy,
      })
      // A payment an admin recorded before this account existed opens now
      // (team, 2026-11-06), so the first page already sees the program.
      await claimWaitingGrants({ id: user._id.toString(), email: user.email, verified: user.verified })
      // An admin invited this email to teach before the account existed (2026-12-19):
      // the claim wrote the role, so this first page already opens the instructor side.
      const taught = await claimFacultyInvites({ id: user._id.toString(), email: user.email, verified: user.verified })
      if (taught > 0 && user.role === "USER") {
        user.role = "INSTRUCTOR"
        user.instructorStatus = "approved"
      }
    }
  } else {
    // Update existing user - only update names if we have real values (from login API, not JWT)
    user.email = authUser.email.toLowerCase()
    user.verified = authUser.isVerified
    // Database is authoritative for role (see the linking branch above) —
    // raise a USER to INSTRUCTOR from Clerk metadata, never demote and never
    // raise to ADMIN (D32; see the linking branch above).
    if (mapRole(authUser.role) === "INSTRUCTOR" && user.role === "USER") {
      user.role = "INSTRUCTOR"
    }

    // Only update names if provided from API and updateNames is true
    if (updateNames && authUser.firstName && authUser.firstName.length > 0) {
      user.firstName = authUser.firstName
    }
    if (updateNames && authUser.lastName && authUser.lastName.length > 0) {
      user.lastName = authUser.lastName
    }

    // Backfill avatar for existing users without one
    if (!user.avatarUrl) {
      user.avatarUrl = generateDefaultAvatarUrl(`${user.firstName} ${user.lastName}`.trim())
    }

    await user.save()
    await attributeExisting(user)
  }

  return {
    id: user._id.toString(),
    authUserId: user.authUserId,
    email: user.email,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    signatureUrl: user.signatureUrl ?? null,
    role: user.role,
    adminLevel: adminLevelOf(user.adminLevel),
    isFacultyAdmin: (user.facultyAdminCourses?.length ?? 0) > 0,
    instructorStatus: user.instructorStatus ?? "none",
    verified: user.verified,
    walletBalance: user.walletBalance,
    hasOnboarded: user.hasOnboarded ?? false,
    preferredLanguage: user.preferredLanguage ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  }
}

/**
 * Get local user by authUserId
 */
export async function getLocalUserByAuthId(authUserId: string): Promise<LocalUser | null> {
  await connectDB()

  // Match the primary id or any linked one (mobile / alternate Clerk instance).
  const user = await User.findOne({
    $or: [{ authUserId }, { linkedAuthIds: authUserId }],
  })

  if (!user) {
    return null
  }

  return {
    id: user._id.toString(),
    authUserId: user.authUserId,
    email: user.email,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    signatureUrl: user.signatureUrl ?? null,
    role: user.role,
    adminLevel: adminLevelOf(user.adminLevel),
    isFacultyAdmin: (user.facultyAdminCourses?.length ?? 0) > 0,
    instructorStatus: user.instructorStatus ?? "none",
    verified: user.verified,
    walletBalance: user.walletBalance,
    hasOnboarded: user.hasOnboarded ?? false,
    preferredLanguage: user.preferredLanguage ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  }
}

/**
 * Get local user by MongoDB _id
 */
export async function getLocalUserById(id: string): Promise<LocalUser | null> {
  await connectDB()

  const user = await User.findById(id)

  if (!user) {
    return null
  }

  return {
    id: user._id.toString(),
    authUserId: user.authUserId,
    email: user.email,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    signatureUrl: user.signatureUrl ?? null,
    role: user.role,
    adminLevel: adminLevelOf(user.adminLevel),
    isFacultyAdmin: (user.facultyAdminCourses?.length ?? 0) > 0,
    instructorStatus: user.instructorStatus ?? "none",
    verified: user.verified,
    walletBalance: user.walletBalance,
    hasOnboarded: user.hasOnboarded ?? false,
    preferredLanguage: user.preferredLanguage ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  }
}
