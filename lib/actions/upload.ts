"use server"

import { z } from "zod/v4"
import { getCurrentUser } from "@/lib/auth"
import {
  generatePresignedUploadUrl,
  generateFileKey,
  generateApplicationDocumentKey,
  hasPrivateResourceBucket,
  R2_BUCKET,
  R2_RESOURCE_BUCKET,
} from "@/lib/r2"

export type PresignedUrlResponse = {
  success: boolean
  uploadUrl?: string
  publicUrl?: string
  key?: string
  error?: string
}

const MB = 1024 * 1024
const IMAGE_MAX_BYTES = 10 * MB
const VIDEO_MAX_BYTES = 2048 * MB
const AUDIO_MAX_BYTES = 25 * MB
/** Public-bucket types only: no SVG (it can run script when opened from the bucket's URL). */
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif", "image/avif", "image/heic", "image/heif"]
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime", "video/3gpp", "video/x-msvideo", "video/x-matroska", "video/mpeg", "video/ogg"]
const AUDIO_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav"]

/**
 * The type and, when the caller gives it, the size of a public upload. A given
 * size is signed in (Content-Length), so the browser's PUT must match it.
 */
function mediaProblem(
  contentType: string,
  types: readonly string[],
  maxBytes: number,
  noun: string,
  sizeBytes?: number
): string | null {
  // A recorded voice note arrives as "audio/webm;codecs=opus": the part before ";" is the type.
  if (typeof contentType !== "string" || !types.includes(contentType.split(";")[0].trim().toLowerCase())) return `Invalid file type. Please upload ${noun}.`
  if (sizeBytes !== undefined && (!Number.isInteger(sizeBytes) || sizeBytes < 1)) return "Choose the file again"
  if (sizeBytes !== undefined && sizeBytes > maxBytes) {
    return `That file is too large. Files of this kind can be up to ${maxBytes / MB} MB.`
  }
  return null
}

/**
 * Get a presigned URL for uploading an image (thumbnail)
 */
export async function getImageUploadUrl(
  filename: string,
  contentType: string,
  sizeBytes?: number
): Promise<PresignedUrlResponse> {
  try {
    if (!(await getCurrentUser())) return { success: false, error: "Sign in to upload files." }

    const problem = mediaProblem(contentType, IMAGE_TYPES, IMAGE_MAX_BYTES, "an image", sizeBytes)
    if (problem) return { success: false, error: problem }

    const key = generateFileKey("image", filename)
    const { uploadUrl, publicUrl } = await generatePresignedUploadUrl(key, contentType, 3600, R2_BUCKET, sizeBytes)

    return { success: true, uploadUrl, publicUrl, key }
  } catch (error) {
    console.error("Image upload URL error:", error)
    return { success: false, error: "Failed to prepare upload. Please try again." }
  }
}

/**
 * Get a presigned URL for uploading a video
 */
export async function getVideoUploadUrl(
  filename: string,
  contentType: string,
  sizeBytes?: number
): Promise<PresignedUrlResponse> {
  try {
    if (!(await getCurrentUser())) return { success: false, error: "Sign in to upload files." }

    const problem = mediaProblem(contentType, VIDEO_TYPES, VIDEO_MAX_BYTES, "a video", sizeBytes)
    if (problem) return { success: false, error: problem }

    const key = generateFileKey("video", filename)
    const { uploadUrl, publicUrl } = await generatePresignedUploadUrl(key, contentType, 3600, R2_BUCKET, sizeBytes)

    return { success: true, uploadUrl, publicUrl, key }
  } catch (error) {
    console.error("Video upload URL error:", error)
    return { success: false, error: "Failed to prepare upload. Please try again." }
  }
}

/**
 * Get a presigned URL for uploading an audio file (voice note)
 */
export async function getAudioUploadUrl(
  filename: string,
  contentType: string,
  sizeBytes?: number
): Promise<PresignedUrlResponse> {
  try {
    if (!(await getCurrentUser())) return { success: false, error: "Sign in to upload files." }

    const problem = mediaProblem(contentType, AUDIO_TYPES, AUDIO_MAX_BYTES, "an audio file", sizeBytes)
    if (problem) return { success: false, error: problem }

    const key = generateFileKey("audio", filename)
    const { uploadUrl, publicUrl } = await generatePresignedUploadUrl(key, contentType, 3600, R2_BUCKET, sizeBytes)

    return { success: true, uploadUrl, publicUrl, key }
  } catch (error) {
    console.error("Audio upload URL error:", error)
    return { success: false, error: "Failed to prepare upload. Please try again." }
  }
}

/** Largest application PDF (2026-11-12): the form never capped it; 25 MB, like assignment files. */
const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024

/** What a document upload may be — server actions take any argument, so every field is checked. */
const DocumentUploadInput = z.object({
  filename: z.string({ error: "Choose a PDF" }).trim().min(1, "Choose a PDF").max(200, "Rename the file to something shorter"),
  contentType: z.literal("application/pdf", { error: "Invalid file type. Please upload a PDF." }),
  sizeBytes: z
    .number({ error: "Choose the PDF again" })
    .int("Choose the PDF again")
    .min(1, "That PDF is empty")
    .max(DOCUMENT_MAX_BYTES, "PDFs can be up to 25 MB"),
})

/**
 * Get a presigned URL for uploading a document (CV / credentials — PDF only).
 * Used by the instructor application flow.
 *
 * 2026-11-12: the PDF goes to the PRIVATE resources bucket, inside the
 * applicant's own folder (lib/r2.ts `applicationDocumentKeyPrefix`), and only
 * the key comes back — never a public URL. The declared size is signed in as
 * Content-Length, so a PUT of any other size fails. Refused outright while
 * R2_RESOURCES_BUCKET_NAME is unset (never a fallback to the public bucket).
 * The application stores the key (`answers.cvKey` / `answers.extraDocumentKey`)
 * and admins open it through getApplicationDocumentUrl (a 5-minute signed link).
 */
export async function getDocumentUploadUrl(
  filename: string,
  contentType: string,
  sizeBytes: number
): Promise<PresignedUrlResponse> {
  try {
    // 2026-11-12: the user is kept, since the key is built inside their own folder.
    // if (!(await getCurrentUser())) return { success: false, error: "Sign in to upload files." }
    const user = await getCurrentUser()
    if (!user) return { success: false, error: "Sign in to upload files." }

    // 2026-11-12: checked with the size below (DocumentUploadInput).
    // if (contentType !== "application/pdf") {
    //   return { success: false, error: "Invalid file type. Please upload a PDF." }
    // }
    const parsed = DocumentUploadInput.safeParse({ filename, contentType, sizeBytes })
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message ?? "Choose a PDF" }
    }
    if (!hasPrivateResourceBucket()) {
      return {
        success: false,
        error: "PDF uploads aren't available right now. Paste a link to your document instead.",
      }
    }

    // 2026-11-12: this put applicants' CVs in the PUBLIC bucket and returned their public URL.
    // const timestamp = Date.now()
    // const randomId = Math.random().toString(36).substring(2, 10)
    // const key = `worldstreet-academy/documents/${timestamp}-${randomId}.pdf`
    // const { uploadUrl, publicUrl } = await generatePresignedUploadUrl(key, contentType)
    //
    // return { success: true, uploadUrl, publicUrl, key }
    const key = generateApplicationDocumentKey(user.id)
    const { uploadUrl } = await generatePresignedUploadUrl(
      key,
      parsed.data.contentType,
      900,
      R2_RESOURCE_BUCKET,
      parsed.data.sizeBytes
    )
    return { success: true, uploadUrl, key }
  } catch (error) {
    console.error("Document upload URL error:", error)
    return { success: false, error: "Failed to prepare upload. Please try again." }
  }
}
