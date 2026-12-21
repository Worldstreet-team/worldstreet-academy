"use client"
import { SearchIcon, UserPlusIcon, XIcon } from "@/components/icons"

import { useState, useEffect, useCallback, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "next/navigation"
import { ArtMessages } from "@/components/shared/illustrations"
import { AnimatePresence, motion } from "motion/react"
import { Topbar } from "@/components/platform/topbar"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { cn } from "@/lib/utils"
import {
  ResponsiveModal,
  ResponsiveModalContent,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal"
import {
  ConversationList,
  ChatHeader,
  MessageBubble,
  MessageInput,
  DateSeparator,
  groupMessagesByDate,
  CallEvent,
  isCallEventMessage,
  MessageContextMenu,
  type Conversation,
  type MessageType,
  type Attachment,
} from "@/components/messages"
import {
  getMessages,
  sendMessage,
  searchUsers,
  getOrCreateConversation,
  getRecentUsers,
  markMessagesAsRead,
  type ConversationWithDetails,
  type MessageWithDetails,
  type UserSearchResult,
} from "@/lib/actions/messages"
import { getImageUploadUrl, getVideoUploadUrl, getAudioUploadUrl } from "@/lib/actions/upload"
import { useMessageEvents } from "@/lib/hooks/use-call-events"
import { useUser } from "@/components/providers/user-provider"
import { ConversationListSkeleton, MessagesAreaSkeleton } from "@/components/skeletons/message-skeletons"
import { useCall } from "@/components/providers/call-provider"
import { useConversations, queryKeys } from "@/lib/hooks/queries"
import type { ConversationWithDetails as ConvType } from "@/lib/actions/messages"


// Extended message type with status for optimistic updates
type OptimisticMessage = MessageWithDetails & { status?: "pending" | "sent" | "error"; uploadProgress?: number; errorText?: string }

/** How often an open thread reads its new messages while the realtime bus is down (see the poll effect). */
const THREAD_POLL_MS = 4_000

export default function MessagesPage() {
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()
  const { data: conversations = [], isLoading } = useConversations()
  const [messages, setMessages] = useState<OptimisticMessage[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedParticipant, setSelectedParticipant] = useState<ConversationWithDetails["participant"] | null>(null)
  const [showMobileChat, setShowMobileChat] = useState(false)
  const [isLoadingMessages, setIsLoadingMessages] = useState(false)
  
  const { startCall, activeCall, callState } = useCall()
  const user = useUser()
  const selectedIdRef = useRef<string | null>(null)
  selectedIdRef.current = selectedId
  
  // User search state
  const [showUserSearch, setShowUserSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([])
  const [isSearching, setIsSearching] = useState(false)
  const [recentUsers, setRecentUsers] = useState<UserSearchResult[]>([])
  const [isLoadingRecent, setIsLoadingRecent] = useState(false)
  // 2026-11-12: a learner can start chats only with classmates, their tutors and support
  // (lib/actions/messages.ts), so the sheet says so, and says why a chat didn't open.
  const isLearner = user.role === "USER"
  const [startError, setStartError] = useState<string | null>(null)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  // Guard ref so the userId/callType URL params are processed only once
  const processedUserIdRef = useRef<string | null>(null)

  // Check for conversation ID in URL query params
  useEffect(() => {
    const conversationId = searchParams.get("c")
    if (conversationId && conversations.length > 0) {
      const conv = conversations.find((c) => c.id === conversationId)
      if (conv) {
        setSelectedId(conversationId)
        setSelectedParticipant(conv.participant)
        setShowMobileChat(true)
      }
    }
  }, [searchParams, conversations])

  // Handle ?userId= (+ optional ?callType=) from Vivid AI call flow
  // Opens the conversation with the user and optionally triggers outgoing call UI
  useEffect(() => {
    const userId = searchParams.get("userId")
    const callType = searchParams.get("callType") as "audio" | "video" | null
    if (!userId || processedUserIdRef.current === userId) return
    processedUserIdRef.current = userId

    async function openConversationAndCall() {
      // Get or create a conversation with this user
      const result = await getOrCreateConversation(userId!)
      if (!result.success || !result.conversationId) return

      // Refresh conversations cache so the new conversation appears in the list
      await queryClient.refetchQueries({ queryKey: queryKeys.conversations })
      const updatedConvs = queryClient.getQueryData<ConvType[]>(queryKeys.conversations)
      const conv = updatedConvs?.find((c) => c.id === result.conversationId)
      const participant = conv?.participant ?? null

      // Select the conversation
      setSelectedId(result.conversationId)
      setSelectedParticipant(participant)
      setShowMobileChat(true)

      // Replace URL to persist conversation and strip userId/callType to prevent re-trigger on refresh
      window.history.replaceState(null, "", `/dashboard/messages?c=${result.conversationId}`)

      // If callType is specified, trigger the outgoing call after a short delay
      // so the call-provider renders with the correct participant context
      if (callType && participant) {
        setTimeout(() => {
          startCall({
            participantId: participant.id,
            participantName: participant.name,
            participantAvatar: participant.avatar || undefined,
            callType,
          })
        }, 300)
      }
    }

    openConversationAndCall()
  }, [searchParams, queryClient, startCall])

  // Load messages when conversation changes
  useEffect(() => {
    async function loadMessages() {
      if (!selectedId) {
        setMessages([])
        return
      }
      setIsLoadingMessages(true)
      const result = await getMessages(selectedId)
      if (result.success && result.messages) {
        setMessages(result.messages)
      }
      setIsLoadingMessages(false)
      // Mark as read and emit read receipts to sender
      markMessagesAsRead(selectedId).then(() => {
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
      })
    }
    loadMessages()
  }, [selectedId])

  // Real-time messages via SSE
  const handleMessageEvent = useCallback((event: import("@/lib/call-events").MessageEventPayload) => {
    if (event.type === "message:new") {
      const currentConvId = selectedIdRef.current
      const isFromMe = event.senderId === user.id
      // If this message is for the active conversation, add it to the list
      if (currentConvId && event.conversationId === currentConvId) {
        const newMsg: MessageWithDetails = {
          id: event.messageId,
          senderId: event.senderId,
          senderName: isFromMe ? "You" : event.senderName,
          senderAvatar: event.senderAvatar,
          content: event.content,
          type: event.messageType,
          fileUrl: event.fileUrl,
          fileUrls: event.fileUrls,
          fileName: event.fileName,
          fileSize: event.fileSize,
          duration: event.duration,
          waveform: event.waveform,
          isOwn: isFromMe,
          isRead: false,
          isDelivered: true,
          timestamp: new Date(event.timestamp),
        }
        setMessages((prev) => {
          if (prev.some((m) => m.id === event.messageId)) return prev
          return [...prev, { ...newMsg, isNew: true } as OptimisticMessage & { isNew?: boolean }]
        })
        // Auto-mark as read since the conversation is open
        if (!isFromMe) markMessagesAsRead(currentConvId)
      }
      // Always refresh conversations for unread counts
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
    } else if (event.type === "message:read") {
      // Update read receipts on own messages when the other user reads them
      if (event.conversationId === selectedIdRef.current) {
        setMessages((prev) => prev.map((m) => 
          m.isOwn && !m.isRead ? { ...m, isRead: true } : m
        ))
      }
      // Refresh conversations to update unread counts
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
    } else if (event.type === "message:deleted") {
      setMessages((prev) => prev.filter((m) => m.id !== event.messageId))
      queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
    }
  }, [queryClient])

  useMessageEvents(user.id, handleMessageEvent)

  /* ── New messages without the realtime bus ──
     2026-11-12: Ably is disabled company-wide (token requests 403), so
     "message:new" never arrives: a reply reached an open thread only when the
     list refetched or the chat was reopened. While a thread is open and the tab
     visible, its new messages are read every few seconds (/api/messages/poll);
     with the bus working, ids dedupe. Own messages come back through the send
     path, so a poll never adds one (racing a send, it would show twice). */
  const messagesRef = useRef<OptimisticMessage[]>([])
  useEffect(() => {
    messagesRef.current = messages
  }, [messages])
  useEffect(() => {
    if (!selectedId || isLoadingMessages) return
    let cancelled = false
    const timer = setInterval(async () => {
      if (document.hidden) return
      const lastId = [...messagesRef.current].reverse().find((m) => /^[a-f0-9]{24}$/.test(m.id))?.id ?? ""
      try {
        const res = await fetch(`/api/messages/poll?conversationId=${selectedId}&lastMessageId=${lastId}`)
        if (!res.ok || cancelled || selectedIdRef.current !== selectedId) return
        const data = (await res.json()) as { messages?: MessageWithDetails[] }
        const incoming = (data.messages ?? []).filter((m) => !m.isOwn)
        if (incoming.length === 0) return
        setMessages((prev) => {
          const known = new Set(prev.map((m) => m.id))
          const added = incoming
            .filter((m) => !known.has(m.id))
            .map((m) => ({ ...m, timestamp: new Date(m.timestamp), isNew: true }) as OptimisticMessage & { isNew?: boolean })
          return added.length > 0 ? [...prev, ...added] : prev
        })
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
      } catch {
        // Offline for a moment: the next tick tries again.
      }
    }, THREAD_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [selectedId, isLoadingMessages, queryClient])

  // Scroll to bottom when messages change (debounced to avoid mid-animation flicker)
  const prevMessagesLenRef = useRef(0)
  useEffect(() => {
    if (!messagesEndRef.current) return
    const isNewMessage = messages.length > prevMessagesLenRef.current
    prevMessagesLenRef.current = messages.length
    // Instant scroll for initial load or new messages
    if (isNewMessage) {
      requestAnimationFrame(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: "instant" })
      })
    }
  }, [messages])

  // Map to ConversationList format
  const mappedConversations: Conversation[] = conversations.map((c) => ({
    id: c.id,
    name: c.participant.name,
    avatar: c.participant.avatar || undefined,
    lastMessage: c.lastMessage,
    lastMessageType: c.lastMessageType,
    isOwnLastMessage: c.isOwnLastMessage,
    timestamp: new Date(c.lastMessageAt),
    unread: c.unreadCount,
    isOnline: c.participant.isOnline,
  }))

  // Map to MessageType format
  const mappedMessages: MessageType[] = messages.map((m) => ({
    id: m.id,
    senderId: m.senderId,
    senderName: m.senderName,
    senderAvatar: m.senderAvatar || undefined,
    content: m.content,
    timestamp: new Date(m.timestamp),
    isOwn: m.isOwn,
    isRead: m.isRead,
    isDelivered: m.isDelivered,
    type: m.type === "text" ? undefined : m.type,
    fileUrl: m.fileUrl,
    fileUrls: m.fileUrls,
    fileName: m.fileName,
    fileSize: m.fileSize,
    duration: m.duration,
    waveform: m.waveform,
    status: m.status,
    uploadProgress: (m as OptimisticMessage).uploadProgress,
    isNew: (m as OptimisticMessage & { isNew?: boolean }).isNew,
  }))

  const messageGroups = groupMessagesByDate(mappedMessages)

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id)
    const conv = conversations.find((c) => c.id === id)
    setSelectedParticipant(conv?.participant || null)
    setShowMobileChat(true)
    // Persist selected conversation in URL for refresh resilience
    window.history.replaceState(null, "", `/dashboard/messages?c=${id}`)
  }, [conversations])

  const handleSendMessage = useCallback(async (content: string, attachments?: Attachment[]) => {
    if (!selectedParticipant) return

    // Generate a temporary ID for optimistic update
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`
    
    let fileData: { url: string; urls?: string[]; name?: string; size?: string; duration?: string; waveform?: number[] } | undefined
    let messageType: "text" | "image" | "video" | "audio" | "file" = "text"
    let previewUrl: string | undefined
    let previewUrls: string[] | undefined

    if (attachments && attachments.length > 0) {
      const attachment = attachments[0]
      
      // Determine message type
      if (attachment.type === "image") messageType = "image"
      else if (attachment.type === "video") messageType = "video"
      else if (attachment.type === "audio") messageType = "audio"
      else messageType = "file"
      
      // Create preview URLs for optimistic display
      if (messageType === "image" && attachments.length > 1) {
        previewUrls = attachments.filter(a => a.type === "image").map(a => a.preview || "")
        previewUrl = previewUrls[0]
      } else {
        previewUrl = attachment.preview
      }
    }

    // Create optimistic message immediately
    const optimisticMessage: OptimisticMessage = {
      id: tempId,
      senderId: selectedParticipant.id,
      senderName: "You",
      senderAvatar: null,
      content: content || "",
      type: messageType,
      fileUrl: previewUrl,
      fileUrls: previewUrls,
      fileName: attachments?.[0]?.file.name,
      fileSize: attachments?.[0]?.file ? `${(attachments[0].file.size / 1024 / 1024).toFixed(2)} MB` : undefined,
      duration: attachments?.[0]?.duration,
      waveform: attachments?.[0]?.waveform,
      isOwn: true,
      isRead: false,
      isDelivered: false,
      timestamp: new Date(),
      status: "pending",
    }

    // Add optimistic message to UI immediately
    setMessages((prev) => [...prev, optimisticMessage])

    try {
      // Process attachment uploads
      if (attachments && attachments.length > 0) {
        const imageAttachments = attachments.filter(a => a.type === "image")

        // Multi-image upload
        if (messageType === "image" && imageAttachments.length > 1) {
          const uploadedUrls: string[] = []
          const totalFiles = imageAttachments.length

          for (let i = 0; i < totalFiles; i++) {
            const attachment = imageAttachments[i]
            const contentType = attachment.file.type || "application/octet-stream"
            const uploadUrlResult = await getImageUploadUrl(attachment.file.name, contentType, attachment.file.size)

            if (!uploadUrlResult.success || !uploadUrlResult.uploadUrl || !uploadUrlResult.publicUrl) {
              throw new Error(uploadUrlResult.error ?? "Couldn't upload the file. Try again.")
            }

            const uploadOk = await new Promise<boolean>((resolve) => {
              const xhr = new XMLHttpRequest()
              xhr.open("PUT", uploadUrlResult.uploadUrl!)
              xhr.setRequestHeader("Content-Type", contentType)
              xhr.upload.onprogress = (event) => {
                if (event.lengthComputable) {
                  const filePct = (event.loaded / event.total)
                  const overallPct = Math.round(((i + filePct) / totalFiles) * 100)
                  setMessages((prev) =>
                    prev.map((m) => m.id === tempId ? { ...m, uploadProgress: overallPct } : m)
                  )
                }
              }
              xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
              xhr.onerror = () => resolve(false)
              xhr.send(attachment.file)
            })

            if (!uploadOk) throw new Error("Upload failed")
            uploadedUrls.push(uploadUrlResult.publicUrl)
          }

          fileData = {
            url: uploadedUrls[0],
            urls: uploadedUrls,
            name: imageAttachments[0].file.name,
            // 2026-12-21: `| 0` cut the total to whole MB, so a set under 1 MB showed "0 MB".
            size: `${(imageAttachments.reduce((sum, a) => sum + a.file.size, 0) / 1024 / 1024).toFixed(2)} MB`,
          }
        } else {
          // Single file upload (image, video, audio, file)
          const attachment = attachments[0]
          const contentType = attachment.file.type || "application/octet-stream"
          let uploadUrlResult

          if (messageType === "image") {
            uploadUrlResult = await getImageUploadUrl(attachment.file.name, contentType, attachment.file.size)
          } else if (messageType === "video") {
            uploadUrlResult = await getVideoUploadUrl(attachment.file.name, contentType, attachment.file.size)
          } else if (messageType === "audio") {
            uploadUrlResult = await getAudioUploadUrl(attachment.file.name, contentType, attachment.file.size)
          } else {
            uploadUrlResult = await getImageUploadUrl(attachment.file.name, contentType, attachment.file.size)
          }

          if (!uploadUrlResult.success || !uploadUrlResult.uploadUrl || !uploadUrlResult.publicUrl) {
            throw new Error(uploadUrlResult.error ?? "Couldn't upload the file. Try again.")
          }

          const uploadOk = await new Promise<boolean>((resolve) => {
            const xhr = new XMLHttpRequest()
            xhr.open("PUT", uploadUrlResult.uploadUrl!)
            xhr.setRequestHeader("Content-Type", contentType)
            xhr.upload.onprogress = (event) => {
              if (event.lengthComputable) {
                const pct = Math.round((event.loaded / event.total) * 100)
                setMessages((prev) =>
                  prev.map((m) => m.id === tempId ? { ...m, uploadProgress: pct } : m)
                )
              }
            }
            xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300)
            xhr.onerror = () => resolve(false)
            xhr.send(attachment.file)
          })

          if (!uploadOk) throw new Error("Upload failed")

          fileData = {
            url: uploadUrlResult.publicUrl,
            name: attachment.file.name,
            size: `${(attachment.file.size / 1024 / 1024).toFixed(2)} MB`,
            duration: attachment.duration,
            waveform: attachment.waveform,
          }
        }
      }

      // Send message to server
      const result = await sendMessage(
        selectedParticipant.id,
        content || (fileData ? "" : ""),
        messageType,
        fileData
      )
      
      if (result.success && result.message) {
        // Replace optimistic message with real one
        setMessages((prev) => 
          prev.map((m) => m.id === tempId ? { ...result.message!, status: "sent" as const } : m)
        )
        
        // Refresh conversations in background (non-blocking)
        queryClient.invalidateQueries({ queryKey: queryKeys.conversations })
      } else {
        throw new Error(result.error || "Failed to send message")
      }
    } catch (error) {
      console.error("Error sending message:", error)
      // Mark message as failed, and say why (the server's reason, or the upload's)
      const errorText = error instanceof Error ? error.message : undefined
      setMessages((prev) =>
        prev.map((m) => m.id === tempId ? { ...m, status: "error" as const, errorText } : m)
      )
    }
  }, [selectedParticipant])

  // Load recent users when search modal opens
  useEffect(() => {
    if (showUserSearch && recentUsers.length === 0) {
      setIsLoadingRecent(true)
      getRecentUsers().then((result) => {
        if (result.success && result.users) {
          setRecentUsers(result.users)
        }
        setIsLoadingRecent(false)
      })
    }
  }, [showUserSearch, recentUsers.length])

  // User search
  const handleSearch = useCallback(async (query: string) => {
    setStartError(null)
    setSearchQuery(query)
    if (query.length < 2) {
      setSearchResults([])
      return
    }
    
    setIsSearching(true)
    const result = await searchUsers(query)
    if (result.success && result.users) {
      setSearchResults(result.users)
    }
    setIsSearching(false)
  }, [])

  const handleStartConversation = useCallback(async (user: UserSearchResult) => {
    setStartError(null)
    const result = await getOrCreateConversation(user.id)
    // 2026-11-12: a refusal (not someone they study with, or not in their plan) was silent.
    if (!result.success) setStartError(result.error ?? "Couldn't open a conversation")
    if (result.success && result.conversationId) {
      setShowUserSearch(false)
      setSearchQuery("")
      setSearchResults([])
      
      // Refresh conversations cache and select the new one
      await queryClient.refetchQueries({ queryKey: queryKeys.conversations })
      const updatedConvs = queryClient.getQueryData<ConvType[]>(queryKeys.conversations)
      if (updatedConvs) {
        const conv = updatedConvs.find((c) => c.id === result.conversationId)
        setSelectedParticipant(conv?.participant || null)
      }
      setSelectedId(result.conversationId)
      setShowMobileChat(true)
    }
  }, [queryClient])

  return (
    <>
      <Topbar title="Messages" />
      
      {/* Hide bottom nav when mobile chat is open */}
      {showMobileChat && (
        <style>{`@media (max-width: 767px) { nav.fixed.bottom-0 { display: none !important; } }`}</style>
      )}
      
      <div className={cn(
        "flex-1 flex overflow-hidden",
        showMobileChat ? "h-[calc(100dvh-4rem)]" : "h-[calc(100dvh-4rem)] pb-16 md:pb-0"
      )}>
        {/* Conversation List - Hidden on mobile when chat is open */}
        <div className={showMobileChat ? "hidden md:flex" : "flex w-full md:w-auto"}>
          <div className="w-full md:w-80 lg:w-96 border-r flex flex-col bg-background h-full">
            {/* Header with New Chat button */}
            <div className="p-3 border-b flex items-center justify-between">
              <h2 className="font-semibold">Messages</h2>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setShowUserSearch(true)}
                className="h-8 w-8"
              >
                <UserPlusIcon  size={18} />
              </Button>
            </div>
            
            {isLoading ? (
              <ConversationListSkeleton count={6} />
            ) : (
              <ConversationList
                conversations={mappedConversations}
                selectedId={selectedId}
                onSelect={handleSelect}
                activeCallConversationId={
                  activeCall && (callState === "connected" || callState === "ringing" || callState === "connecting")
                    ? activeCall.conversationId ?? null
                    : null
                }
              />
            )}
          </div>
        </div>

        {/* Chat Area */}
        <div className={`flex-1 flex flex-col bg-muted/10 overflow-hidden ${!showMobileChat ? "hidden md:flex" : "flex"}`}>
          {selectedParticipant ? (
            <>
              <ChatHeader
                name={selectedParticipant.name}
                avatar={selectedParticipant.avatar || undefined}
                isOnline={selectedParticipant.isOnline}
                showBackButton
                onBack={() => setShowMobileChat(false)}
                onVideoCall={() => selectedParticipant && startCall({
                  participantId: selectedParticipant.id,
                  participantName: selectedParticipant.name,
                  participantAvatar: selectedParticipant.avatar || undefined,
                  callType: "video",
                })}
                onAudioCall={() => selectedParticipant && startCall({
                  participantId: selectedParticipant.id,
                  participantName: selectedParticipant.name,
                  participantAvatar: selectedParticipant.avatar || undefined,
                  callType: "audio",
                })}
              />

              {isLoadingMessages ? (
                <div className="flex-1 overflow-hidden">
                  <MessagesAreaSkeleton />
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto max-h-[calc(100dvh-16rem)] md:max-h-[calc(100dvh-12rem)]">
                    <div className="px-3 py-4 space-y-1 max-w-3xl mx-auto w-full">
                      {messageGroups.length === 0 ? (
                        <div className="flex flex-col items-center justify-center py-12 px-4">
                          <ArtMessages className="w-44 sm:w-52 mb-4" />
                          <h3 className="text-base font-semibold mb-1">No messages here yet</h3>
                          <p className="text-sm text-muted-foreground text-center max-w-xs">
                            Be the first to send a hello! Start a conversation and connect.
                          </p>
                        </div>
                      ) : (
                        messageGroups.map((group) => (
                          <div key={group.date.toISOString()}>
                            <DateSeparator date={group.date} />
                            <div className="space-y-0.5">
                              <AnimatePresence initial={false}>
                              {group.messages.map((msg, i) => {
                                const prev = group.messages[i - 1]
                                const next = group.messages[i + 1]

                                // Check if same sender and within same minute
                                const isSameSenderAsPrev = prev && prev.senderId === msg.senderId
                                const prevSameMinute = isSameSenderAsPrev && prev &&
                                  Math.floor(new Date(prev.timestamp).getTime() / 60000) === Math.floor(new Date(msg.timestamp).getTime() / 60000)

                                const isSameSenderAsNext = next && next.senderId === msg.senderId
                                const nextSameMinute = isSameSenderAsNext && next &&
                                  Math.floor(new Date(next.timestamp).getTime() / 60000) === Math.floor(new Date(msg.timestamp).getTime() / 60000)

                                const isGroupStart = !prevSameMinute
                                const isGroupEnd = !nextSameMinute

                                // Render call event messages with special UI
                                if (isCallEventMessage(msg.content)) {
                                  return (
                                    <motion.div
                                      key={msg.id}
                                      initial={msg.isNew ? { opacity: 0, y: 10 } : false}
                                      animate={{ opacity: 1, y: 0 }}
                                      exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
                                    >
                                    <CallEvent
                                      content={msg.content}
                                      isOwn={msg.isOwn}
                                      timestamp={msg.timestamp}
                                      onCallback={(type) => selectedParticipant && startCall({
                                        participantId: selectedParticipant.id,
                                        participantName: selectedParticipant.name,
                                        participantAvatar: selectedParticipant.avatar || undefined,
                                        callType: type,
                                      })}
                                    />
                                    </motion.div>
                                  )
                                }

                                return (
                                  <motion.div
                                    key={msg.id}
                                    initial={msg.isNew ? { opacity: 0, y: 10 } : false}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
                                  >
                                  <MessageContextMenu
                                    messageId={msg.id}
                                    content={msg.content}
                                    isOwn={msg.isOwn}
                                    onDeleted={(id) => setMessages((prev) => prev.filter((m) => m.id !== id))}
                                  >
                                    <MessageBubble
                                      message={msg}
                                      showAvatar={isGroupStart}
                                      showTimestamp={isGroupEnd}
                                    />
                                  </MessageContextMenu>
                                  </motion.div>
                                )
                              })}
                              </AnimatePresence>
                            </div>
                          </div>
                        ))
                      )}
                      <div ref={messagesEndRef} />
                    </div>
                  </div>

                  <MessageInput
                    onSendMessage={handleSendMessage}
                  />
                </>
              )}
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground">
              <div className="text-center">
                <ArtMessages className="mx-auto mb-4 w-44" />
                <p className="text-sm">Select a conversation or start a new one</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-4"
                  onClick={() => setShowUserSearch(true)}
                >
                  <UserPlusIcon  size={16} className="mr-2" />
                  New Conversation
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* User Search Modal (bottom sheet on mobile) */}
      <ResponsiveModal open={showUserSearch} onOpenChange={setShowUserSearch}>
        <ResponsiveModalContent className="sm:max-w-md">
          <ResponsiveModalHeader>
            <ResponsiveModalTitle>New Conversation</ResponsiveModalTitle>
          </ResponsiveModalHeader>
          <div className="space-y-4">
            <div className="relative">
              <SearchIcon
                
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              {/* 2026-11-12: learners search only the people they may message. Was: placeholder="Search users by name or email..." */}
              <Input
                placeholder={isLearner ? "Search classmates and tutors..." : "Search users by name or email..."}
                value={searchQuery}
                onChange={(e) => handleSearch(e.target.value)}
                className="pl-9"
              />
              {searchQuery && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute right-1 top-1/2 -translate-y-1/2 h-7 w-7"
                  onClick={() => {
                    setSearchQuery("")
                    setSearchResults([])
                  }}
                >
                  <XIcon  size={14} />
                </Button>
              )}
            </div>

            {startError && (
              <p role="alert" className="text-sm text-destructive">
                {startError}
              </p>
            )}

            <ScrollArea className="h-[300px]">
              {searchQuery.length >= 2 ? (
                isSearching ? (
                  <div className="text-center py-8 text-muted-foreground text-sm">
                    Searching...
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground text-sm">
                    {/* 2026-11-12: a learner is told who they can message. Was: No users found */}
                    {isLearner ? (
                      <>
                        No one found.
                        <br />
                        You can message classmates and tutors from your programs, and our support team.
                      </>
                    ) : (
                      "No users found"
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {searchResults.map((user) => (
                      <button
                        key={user.id}
                        onClick={() => handleStartConversation(user)}
                        className="w-full p-3 text-left hover:bg-muted rounded-lg transition-colors flex items-center gap-3"
                      >
                        <Avatar className="h-10 w-10">
                          <AvatarImage src={user.avatar || undefined} />
                          <AvatarFallback>{user.name[0]?.toUpperCase()}</AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm truncate">{user.name}</p>
                          <p className="text-xs text-muted-foreground truncate">
                            @{user.username} · {user.role}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                    {/* 2026-11-12: a learner sees their tutors, classmates and support. Was: Recently Added */}
                    {isLearner ? "People you study with" : "Recently Added"}
                  </p>
                  {isLoadingRecent ? (
                    <div className="grid grid-cols-4 gap-2">
                      {Array.from({ length: 8 }).map((_, i) => (
                        <div key={i} className="flex flex-col items-center gap-1">
                          <div className="h-12 w-12 rounded-full bg-muted animate-pulse" />
                          <div className="h-3 w-10 rounded bg-muted animate-pulse" />
                        </div>
                      ))}
                    </div>
                  ) : recentUsers.length === 0 ? (
                    <div className="text-center py-6 text-muted-foreground text-sm">
                      {/* 2026-11-12: Was: No users yet */}
                      {isLearner
                        ? "You can message classmates and tutors from your programs, and our support team."
                        : "No users yet"}
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-2">
                      {recentUsers.map((user) => (
                        <button
                          key={user.id}
                          onClick={() => handleStartConversation(user)}
                          className="flex flex-col items-center gap-1 p-1.5 rounded-lg hover:bg-muted transition-colors"
                        >
                          <Avatar className="h-12 w-12">
                            <AvatarImage src={user.avatar || undefined} />
                            <AvatarFallback className="text-sm">
                              {user.name[0]?.toUpperCase()}
                            </AvatarFallback>
                          </Avatar>
                          <p className="text-xs font-medium truncate w-full text-center">
                            {user.name.split(" ")[0]}
                          </p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </ScrollArea>
          </div>
        </ResponsiveModalContent>
      </ResponsiveModal>
    </>
  )
}
