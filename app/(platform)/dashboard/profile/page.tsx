"use client"
import { CameraIcon, CheckIcon, PencilLineIcon } from "@/components/icons"

import { useRef, useState, useTransition } from "react"
import { AlumniChip } from "@/components/dashboard/alumni-chip"
import { Topbar } from "@/components/platform/topbar"
import { Card, CardContent } from "@/components/ui/card"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { useUser } from "@/components/providers/user-provider"
import { PageHeader } from "@/components/shared/page-header"
import { SignatureCanvas } from "@/components/shared/signature-canvas"
import { CountryCard } from "@/components/platform/country-card"
import { updateAvatar, updateProfile } from "@/lib/actions/profile"
import { getImageUploadUrl } from "@/lib/actions/upload"
import { useMyCertificates } from "@/lib/hooks/queries"
import { cn } from "@/lib/utils"


export default function ProfilePage() {
  const user = useUser()
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const [isUploading, setIsUploading] = useState(false)
  const [avatarPreview, setAvatarPreview] = useState(user.avatarUrl)
  const [signatureUrl, setSignatureUrl] = useState(user.signatureUrl)
  const [showSignatureCanvas, setShowSignatureCanvas] = useState(false)

  const [isEditing, setIsEditing] = useState(false)
  const [firstName, setFirstName] = useState(user.firstName)
  const [lastName, setLastName] = useState(user.lastName)
  const [bio, setBio] = useState(user.bio ?? "")
  const [isPending, startTransition] = useTransition()
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [avatarError, setAvatarError] = useState<string | null>(null)

  const initials =
    `${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase() ||
    user.email?.[0]?.toUpperCase() ||
    "U"
  const { data: certificates = [] } = useMyCertificates()
  const fullName =
    `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "User"
  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
        // 2026-11-12: one zone for the server render and the browser, or a
        // month-end signup (UTC vs Lagos) mismatched on hydration.
        timeZone: "Africa/Lagos",
      })
    : "—"

  const handleAvatarUpload = async (file: File) => {
    if (!file.type.startsWith("image/")) return
    setIsUploading(true)
    setAvatarError(null)
    try {
      const result = await getImageUploadUrl(file.name, file.type)
      if (!result.success || !result.uploadUrl || !result.publicUrl) {
        setAvatarError("We couldn't upload that photo. Please try again.")
        return
      }
      // 2026-11-12: a failed upload (or save) still set the new photo, which
      // then showed broken; each step is checked now.
      // await fetch(result.uploadUrl, {
      //   method: "PUT",
      //   body: file,
      //   headers: { "Content-Type": file.type },
      // })
      // await updateAvatar(result.publicUrl)
      const put = await fetch(result.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": file.type },
      })
      if (!put.ok) {
        setAvatarError("We couldn't upload that photo. Please try again.")
        return
      }
      const savedAvatar = await updateAvatar(result.publicUrl)
      if (!savedAvatar.success) {
        setAvatarError(savedAvatar.error ?? "We couldn't save your photo. Please try again.")
        return
      }
      setAvatarPreview(result.publicUrl)
    } catch (err) {
      console.error("Avatar upload error:", err)
      setAvatarError("We couldn't upload that photo. Check your connection and try again.")
    } finally {
      setIsUploading(false)
    }
  }

  const handleSaveProfile = () => {
    setSaveError(null)
    startTransition(async () => {
      // 2026-11-12: a refusal (a blank first name) said nothing, and a thrown
      // call (a tab left open across a deploy) reached the error boundary.
      // const result = await updateProfile({ firstName, lastName, bio })
      let result: Awaited<ReturnType<typeof updateProfile>>
      try {
        result = await updateProfile({ firstName, lastName, bio })
      } catch {
        result = { success: false, error: "We couldn't reach the server. Reload the page and try again." }
      }
      if (result.success) {
        setSaved(true)
        setIsEditing(false)
        setTimeout(() => setSaved(false), 2500)
      } else {
        setSaveError(result.error ?? "We couldn't save your profile. Please try again.")
      }
    })
  }

  return (
    <>
      <Topbar title="Profile" />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:px-8 md:pb-12 md:pt-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 *:max-w-3xl">
          <PageHeader title="Profile" subline="Manage your account information." />

          {/* ── Avatar + Identity card ──────────────────────────── */}
          <Card className="overflow-hidden rounded-card">
            <CardContent className="p-6 space-y-6">
              {/* Avatar row */}
              <div className="flex items-center gap-5">
                <button
                  type="button"
                  className="group relative shrink-0"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={isUploading}
                >
                  <Avatar className="h-20 w-20 ring-2 ring-surface-strong">
                    {avatarPreview && (
                      <AvatarImage src={avatarPreview} alt={fullName} />
                    )}
                    <AvatarFallback className="text-20 bg-primary/10 text-primary">
                      {initials}
                    </AvatarFallback>
                  </Avatar>

                  <div
                    className={cn(
                      "absolute inset-0 rounded-full bg-black/40 flex items-center justify-center transition-opacity",
                      isUploading
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100"
                    )}
                  >
                    {isUploading ? (
                      <svg
                        className="animate-spin h-5 w-5 text-white"
                        viewBox="0 0 24 24"
                        fill="none"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="3"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        />
                      </svg>
                    ) : (
                      <CameraIcon
                        
                        size={18}
                        className="text-white" />
                    )}
                  </div>

                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) handleAvatarUpload(f)
                      e.target.value = ""
                    }}
                  />
                </button>

                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-16 font-semibold">{fullName}</h2>
                    {certificates.length > 0 && <AlumniChip />}
                  </div>
                  <p className="break-all text-14 text-muted-foreground">{user.email}</p>
                  <p className="text-12 text-muted-foreground capitalize">
                    {user.role.toLowerCase()} &middot; Since {memberSince}
                  </p>
                  {avatarError && (
                    <p role="alert" className="text-12 text-error-text">
                      {avatarError}
                    </p>
                  )}
                </div>
              </div>

              <Separator />

              {/* ── Editable fields ────────────────────────────── */}
              {isEditing ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="firstName">First Name</Label>
                      <Input
                        id="firstName"
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                        maxLength={60}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="lastName">Last Name</Label>
                      <Input
                        id="lastName"
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                        maxLength={60}
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="bio">Bio</Label>
                    <Textarea
                      id="bio"
                      value={bio}
                      onChange={(e) => setBio(e.target.value)}
                      maxLength={1000}
                      className="min-h-20"
                      placeholder="Tell us about yourself..."
                    />
                  </div>
                  {saveError && (
                    <p role="alert" className="text-12 text-error-text">
                      {saveError}
                    </p>
                  )}
                  <div className="flex gap-2.5 justify-end pt-1">
                    <Button
                      variant="outline"
                      className="h-10 px-4"
                      onClick={() => {
                        setIsEditing(false)
                        setFirstName(user.firstName)
                        setLastName(user.lastName)
                        setBio(user.bio ?? "")
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      className="h-10 px-5"
                      onClick={handleSaveProfile}
                      disabled={isPending}
                    >
                      {isPending ? "Saving…" : "Save Changes"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <p className="text-12 font-medium text-muted-foreground uppercase tracking-wider">
                        Full Name
                      </p>
                      <p className="mt-1 text-14">{fullName}</p>
                    </div>
                    <div>
                      <p className="text-12 font-medium text-muted-foreground uppercase tracking-wider">
                        Email
                      </p>
                      <p className="mt-1 break-all text-14">{user.email}</p>
                    </div>
                  </div>
                  {bio && (
                    <div>
                      <p className="text-12 font-medium text-muted-foreground uppercase tracking-wider">
                        Bio
                      </p>
                      <p className="mt-1 text-14 text-muted-foreground">{bio}</p>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    {saved && (
                      <p className="text-12 text-success-text flex items-center gap-1">
                        <CheckIcon  size={14} />
                        Profile updated
                      </p>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="ml-auto gap-1.5"
                      onClick={() => setIsEditing(true)}
                    >
                      <PencilLineIcon  size={14} />
                      Edit Profile
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Country card (spec §14 testimonials) ─────────────── */}
          <CountryCard />

          {/* ── Signature card ──────────────────────────────────── */}
          <Card className="rounded-card">
            <CardContent className="p-6 space-y-4">
              <div>
                <h3 className="text-14 font-semibold">Certificate Signature</h3>
                <p className="text-12 text-muted-foreground mt-0.5">
                  Your signature will appear on course certificates.
                </p>
              </div>

              {signatureUrl && !showSignatureCanvas ? (
                <div className="flex items-center gap-4">
                  <div className="w-48 h-20 rounded-lg border border-line-subtle bg-surface-default flex items-center justify-center overflow-hidden">
                    <img
                      src={signatureUrl}
                      alt="Your signature"
                      className="h-full w-auto object-contain p-2"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <p className="text-12 text-success-text flex items-center gap-1">
                      <CheckIcon  size={14} />
                      Signature saved
                    </p>
                    <button
                      onClick={() => setShowSignatureCanvas(true)}
                      className="text-12 text-muted-foreground hover:text-primary underline underline-offset-2 transition-colors"
                    >
                      Change signature
                    </button>
                  </div>
                </div>
              ) : (
                <SignatureCanvas
                  currentSignatureUrl={signatureUrl}
                  onSave={(url) => {
                    setSignatureUrl(url)
                    setShowSignatureCanvas(false)
                  }}
                  onCancel={
                    signatureUrl ? () => setShowSignatureCanvas(false) : undefined
                  }
                />
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  )
}
