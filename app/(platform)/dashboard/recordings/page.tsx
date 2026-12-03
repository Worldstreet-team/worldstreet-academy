import { Topbar } from "@/components/platform/topbar"
import { PageHeader } from "@/components/shared/page-header"
import { RecordingsList } from "@/components/recordings/recordings-list"

export const metadata = { title: "Recordings" }

/** Recordings of past live classes, for programs whose plan includes recorded classes. */
export default function RecordingsPage() {
  return (
    <>
      <Topbar title="Recordings" />
      <div className="flex-1 px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:px-8 md:pb-12 md:pt-8 lg:px-12">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 *:max-w-4xl">
          <PageHeader
            title="Recordings"
            subline="Watch your past live classes again. Recordings play here and can't be downloaded."
          />
          <RecordingsList />
        </div>
      </div>
    </>
  )
}
