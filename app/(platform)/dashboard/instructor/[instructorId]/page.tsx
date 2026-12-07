import { BookOpenIcon, CalendarIcon, ChevronLeftIcon, ExternalLinkIcon, GlobeIcon, StarIcon, UsersIcon } from "@/components/icons"
import { notFound } from "next/navigation"
import Link from "next/link"
import Image from "next/image"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Topbar } from "@/components/platform/topbar"
import { MessageInstructorButton } from "./message-instructor-button"
import {
  fetchInstructorProfile,
  fetchInstructorPublicCourses,
  fetchEnrolledCoursesFromInstructor,
  fetchFacultyUsername,
} from "@/lib/actions/student"
import { facultyHref } from "@/lib/faculty"


// Force dynamic rendering to show fresh instructor avatars
export const revalidate = 0

export default async function InstructorProfilePage({
  params,
}: {
  params: Promise<{ instructorId: string }>
}) {
  const { instructorId } = await params

  const [instructor, courses, enrolledCourses, facultyUsername] = await Promise.all([
    fetchInstructorProfile(instructorId),
    fetchInstructorPublicCourses(instructorId),
    fetchEnrolledCoursesFromInstructor(instructorId).catch(() => []),
    fetchFacultyUsername(instructorId),
  ])

  if (!instructor) notFound()

  const memberSince = new Date(instructor.createdAt).toLocaleDateString(
    "en-US",
    {
      year: "numeric",
      month: "long",
    }
  )

  const initials = instructor.fullName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()

  return (
    <>
      <Topbar 
        title="Instructor Profile"
        breadcrumbOverrides={{ 
          [instructorId]: instructor.fullName,
          instructor: "Instructors"
        }}
      />
      <div className="flex-1 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-8">
        {/* Header */}
        <div className="relative bg-surface-elevated border-b border-line-subtle pt-4 pb-8 px-4 md:px-6 lg:px-8">
          {/* Back button */}
          <Button
            variant="ghost"
            size="icon-sm"
            render={<Link href="/dashboard/courses" />}
            className="absolute top-3 left-3 md:left-6"
          >
            <ChevronLeftIcon  size={16} />
          </Button>

          <div className="flex flex-col items-center text-center pt-8 space-y-4">
            <Avatar className="h-24 w-24 border-4 border-background shadow-overlay">
              {instructor.avatarUrl && (
                <AvatarImage
                  src={instructor.avatarUrl}
                  alt={instructor.fullName}
                />
              )}
              <AvatarFallback className="text-24">{initials}</AvatarFallback>
            </Avatar>

            <div className="space-y-1">
              <h1 className="font-display text-[28px] font-semibold tracking-[-0.02em]">{instructor.fullName}</h1>
              {instructor.headline && (
                <p className="text-muted-foreground">{instructor.headline}</p>
              )}
            </div>

            {/* Stats */}
            {(instructor.totalCourses > 0 || instructor.totalStudents > 0) && (
              <div className="flex items-center gap-6 text-14">
                {instructor.totalCourses > 0 && (
                  <div className="flex items-center gap-1.5">
                    <BookOpenIcon
                      
                      size={16}
                      className="text-primary" />
                    <span className="font-semibold">{instructor.totalCourses}</span>
                    <span className="text-muted-foreground">
                      {instructor.totalCourses === 1 ? 'Course' : 'Courses'}
                    </span>
                  </div>
                )}
                {instructor.totalStudents > 0 && (
                  <div className="flex items-center gap-1.5">
                    <UsersIcon
                      
                      size={16}
                      className="text-primary" />
                    <span className="font-semibold">
                      {instructor.totalStudents.toLocaleString()}
                    </span>
                    <span className="text-muted-foreground">
                      {instructor.totalStudents === 1 ? 'Student' : 'Students'}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Expertise Tags */}
            {instructor.expertise.length > 0 && (
              <div className="flex flex-wrap justify-center gap-2">
                {instructor.expertise.map((skill) => (
                  <Badge key={skill} variant="secondary" className="text-12">
                    {skill}
                  </Badge>
                ))}
              </div>
            )}

            {/* Message button + the public faculty page, only when it resolves */}
            <div className="flex flex-wrap items-start justify-center gap-2">
              <MessageInstructorButton instructorId={instructorId} />
              {facultyUsername && (
                <Button variant="outline" size="sm" className="gap-1.5" render={<Link href={facultyHref(facultyUsername)} />}>
                  <GlobeIcon size={14} aria-hidden />
                  Public profile
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 md:p-6 lg:p-8 space-y-6 max-w-4xl mx-auto">
          {/* Bio */}
          {instructor.bio && (
            <div className="space-y-2">
              <h2 className="text-16 font-semibold">About</h2>
              <p className="text-14 text-muted-foreground leading-[1.625]">
                {instructor.bio}
              </p>
            </div>
          )}

          {/* Member since & Social Links */}
          <div className="flex flex-wrap items-center gap-4 text-14 text-muted-foreground">
            <div className="flex items-center gap-1.5">
              <CalendarIcon  size={14} />
              <span>Member since {memberSince}</span>
            </div>

            {instructor.socialLinks.website && (
              <a
                href={instructor.socialLinks.website}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 hover:text-primary transition-colors"
              >
                <ExternalLinkIcon  size={14} />
                <span>Website</span>
              </a>
            )}

            {instructor.socialLinks.twitter && (
              <a
                href={`https://twitter.com/${instructor.socialLinks.twitter}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 hover:text-primary transition-colors"
              >
                <span>@{instructor.socialLinks.twitter}</span>
              </a>
            )}

            {instructor.socialLinks.linkedin && (
              <a
                href={instructor.socialLinks.linkedin}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 hover:text-primary transition-colors"
              >
                <span>LinkedIn</span>
              </a>
            )}
          </div>

          <Separator />

          {/* Enrolled courses from this instructor */}
          {enrolledCourses.length > 0 && (
            <>
              <div className="space-y-4">
                <h2 className="text-16 font-semibold">
                  Your enrolled courses
                  <span className="text-muted-foreground font-normal text-14 ml-2">
                    ({enrolledCourses.length})
                  </span>
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {enrolledCourses.map((course) => (
                    <CourseCard key={course.id} course={course} enrolled />
                  ))}
                </div>
              </div>
              <Separator />
            </>
          )}

          {/* All Courses */}
          <div className="space-y-4">
            <h2 className="text-16 font-semibold">
              All courses
              <span className="text-muted-foreground font-normal text-14 ml-2">
                ({courses.length})
              </span>
            </h2>
            {courses.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                {courses.map((course) => {
                  const isEnrolled = enrolledCourses.some(
                    (ec) => ec.id === course.id
                  )
                  return (
                    <CourseCard
                      key={course.id}
                      course={course}
                      enrolled={isEnrolled}
                    />
                  )
                })}
              </div>
            ) : (
              <p className="text-14 text-muted-foreground text-center py-8">
                No courses published yet.
              </p>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

function CourseCard({
  course,
  enrolled = false,
}: {
  course: {
    id: string
    title: string
    thumbnailUrl: string | null
    level: string
    pricing: "free" | "paid"
    price: number | null
    totalLessons: number
    enrolledCount: number
    rating: number | null
  }
  enrolled?: boolean
}) {
  return (
    <Link href={`/dashboard/courses/${course.id}`}>
      <Card className="overflow-hidden transition-shadow">
        {/* Thumbnail */}
        <div className="relative aspect-video bg-muted">
          {course.thumbnailUrl ? (
            <Image
              src={course.thumbnailUrl}
              alt={course.title}
              fill
              className="object-cover"
              sizes="(max-width: 640px) 100vw, 50vw"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center">
              <BookOpenIcon
                
                size={32}
                className="text-muted-foreground" />
            </div>
          )}

          {/* Enrolled badge */}
          {enrolled && (
            <Badge className="absolute top-2 left-2 text-[10px] bg-success-solid hover:bg-success-solid/90">
              Enrolled
            </Badge>
          )}

          {/* Price badge */}
          <Badge
            variant={course.pricing === "free" ? "secondary" : "default"}
            className="absolute top-2 right-2 text-[10px]"
          >
            {course.pricing === "free" ? "Free" : `$${course.price}`}
          </Badge>
        </div>

        <CardContent className="p-3 space-y-2">
          <h3 className="font-semibold text-14 line-clamp-2">{course.title}</h3>

          <div className="flex items-center justify-between text-12 text-muted-foreground">
            <div className="flex items-center gap-2">
              <span className="capitalize">{course.level}</span>
              <span>·</span>
              <span>{course.totalLessons} lessons</span>
            </div>

            {course.rating && (
              <div className="flex items-center gap-1">
                <StarIcon
                  
                  size={12}
                  className="text-orange-500"
                  fill="currentColor" />
                <span>{course.rating}</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <UsersIcon  size={12} />
            <span>{course.enrolledCount.toLocaleString()} students</span>
          </div>
        </CardContent>
      </Card>
    </Link>
  )
}
