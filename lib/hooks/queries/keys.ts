/** Centralized query key factory — ensures consistent cache keys across the app */
export const queryKeys = {
  // ── Courses (Student) ──
  enrollments: ["enrollments"] as const,
  bookmarks: ["bookmarks"] as const,
  enrollmentIntent: ["enrollment-intent"] as const,
  certificates: ["certificates"] as const,
  browseCourses: (filters?: { level?: string; pricing?: string }) =>
    filters ? ["browse-courses", filters] as const : ["browse-courses"] as const,

  // ── Courses (Instructor) ──
  instructorCourses: ["instructor-courses"] as const,

  // ── Meetings ──
  meetings: ["meetings"] as const,
  meetingHistory: ["meeting-history"] as const,
  meetingInvites: ["meeting-invites"] as const,
  instructorMeetingCourses: ["instructor-meeting-courses"] as const,
  upcomingClasses: ["upcoming-classes"] as const,
  classBoard: ["class-board"] as const,

  // ── Messages ──
  conversations: ["conversations"] as const,
  messages: (conversationId: string) => ["messages", conversationId] as const,
  unreadCount: ["unread-count"] as const,

  // ── Notifications ──
  notifications: ["notifications"] as const,

  // ── Wallet ── every key starts with "wallet"; invalidate `wallet` after money moves.
  wallet: ["wallet"] as const,
  walletOverview: ["wallet", "overview"] as const,
  walletBalance: ["wallet", "balance"] as const,
  walletTransactions: ["wallet", "transactions"] as const,
  walletBanks: ["wallet", "banks"] as const,
  walletSavedBanks: ["wallet", "saved-banks"] as const,
  walletKyc: ["wallet", "kyc"] as const,

  // ── Exams ──
  examStatus: (courseId: string) => ["exam-status", courseId] as const,
  examAttempt: (attemptId: string) => ["exam-attempt", attemptId] as const,
  courseExam: (courseId: string) => ["course-exam", courseId] as const,
  assessments: ["assessments"] as const,
  points: ["points"] as const,
  mastery: ["mastery"] as const,
  mentorship: ["mentorship"] as const,
  mentorshipQueue: ["mentorship-queue"] as const,
  courseAssignments: (courseId: string) => ["course-assignments", courseId] as const,
  studentAssignment: (assignmentId: string) => ["student-assignment", assignmentId] as const,

  // ── Instructor application ──
  myApplication: ["my-instructor-application"] as const,

  // ── Admin ──
  adminOverview: ["admin", "overview"] as const,
  adminClasses: ["admin", "classes"] as const,
  adminUsers: (filters?: { role?: string; search?: string; page?: number }) =>
    filters ? (["admin", "users", filters] as const) : (["admin", "users"] as const),
  adminUserDetail: (userId: string) => ["admin", "user", userId] as const,
  adminTeam: ["admin", "team"] as const,
  adminFacultyAdmins: ["admin", "team", "faculty"] as const,
  adminOrders: (filters?: { status?: string; channel?: string; q?: string; page?: number }) =>
    filters ? (["admin", "orders", filters] as const) : (["admin", "orders"] as const),
  adminOrderDetail: (orderId: string) => ["admin", "order", orderId] as const,
  adminEarnings: (filters?: { status?: string; page?: number }) =>
    filters ? (["admin", "earnings", filters] as const) : (["admin", "earnings"] as const),
  adminCourses: (filters?: { status?: string; search?: string; page?: number; review?: string }) =>
    filters ? (["admin", "courses", filters] as const) : (["admin", "courses"] as const),
  adminEnrollments: (filters?: {
    course?: string
    status?: string
    payment?: string
    package?: string
    search?: string
    page?: number
  }) =>
    filters ? (["admin", "enrollments", filters] as const) : (["admin", "enrollments"] as const),
  adminReviews: (filters?: { filter?: string; page?: number }) =>
    filters ? (["admin", "reviews", filters] as const) : (["admin", "reviews"] as const),
  adminApplications: (filters?: { status?: string; page?: number }) =>
    filters ? (["admin", "applications", filters] as const) : (["admin", "applications"] as const),
  adminApplicationDetail: (id: string) => ["admin", "application", id] as const,
  adminEspeePayments: (filters?: { status?: string; page?: number }) =>
    filters ? (["admin", "espee-payments", filters] as const) : (["admin", "espee-payments"] as const),
  adminEspeePaymentDetail: (id: string) => ["admin", "espee-payment", id] as const,
  adminNairaRate: ["admin", "naira-rate"] as const,
  adminPaidLearnerPrograms: ["admin", "paid-learners", "programs"] as const,
  adminPaidLearners: (filters?: { status?: string; search?: string; page?: number }) =>
    filters ? (["admin", "paid-learners", "list", filters] as const) : (["admin", "paid-learners", "list"] as const),
  adminPaidRegister: (filters: { payment?: string; search?: string; page?: number }) => ["admin", "paid-learners", "register", filters] as const,
  adminSellerApplications: (filters?: { status?: string; page?: number }) =>
    filters ? (["admin", "seller-applications", filters] as const) : (["admin", "seller-applications"] as const),
  adminFacultyProfile: (userId: string) => ["admin", "faculty-profile", userId] as const,
  adminEvents: (filters?: { level?: string; area?: string; q?: string; page?: number }) =>
    filters ? (["admin", "events", filters] as const) : (["admin", "events"] as const),
} as const
