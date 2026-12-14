import { CourseEditor } from "@/components/instructor/course-editor"
import { marketplaceShares } from "@/lib/marketplace-shares"
import { sellerSplitNote } from "@/lib/marketplace"

export default async function NewCoursePage() {
  const shares = await marketplaceShares()
  return <CourseEditor splitNote={sellerSplitNote(shares.ownLink, shares.academy)} />
}
