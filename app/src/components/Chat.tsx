"use client";
/** OLD VERSION */
import { interfaceFetch as fetch } from "@/lib/interfaceRequests";

import {
  Dispatch,
  ReactNode,
  SetStateAction,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocale, useTranslations } from "next-intl";
import { format } from "date-fns";
import { enUS, es } from "date-fns/locale";
import { toast } from "sonner";
import { Message, NewMessage, User, UserForChat } from "@/lib/types";
import isBlobLink, { getImageUrl } from "@/lib/img";
import { Button, Modal } from "@/app/src/ui";
import ImageUploader from "./ImageUploader";
import FileUploader from "./FileUploader";
import { useUser } from "./UserProvider";
import UserCircle from "./UserCircle";
import Loader from "./Loader";
import styles from "./css/Chat.module.css";

interface ChatFileAttachment {
  url: string;
  file_name: string;
}

function parseFileAttachment(text: string): ChatFileAttachment | null {
  try {
    const parsed = JSON.parse(text);
    if (
      typeof parsed?.url === "string" &&
      typeof parsed?.file_name === "string"
    ) {
      return {
        url: parsed.url,
        file_name: parsed.file_name,
      };
    }
  } catch {}
  return null;
}

function parseBriefLink(
  text: string
): { cleanText: string; url: string } | null {
  const urlMatch = text.match(/(\/daily-brief\?\S+)/);
  if (urlMatch) {
    return {
      cleanText: text
        .replace(urlMatch[0], "")
        .replace(/\s*Open the brief to review the reports and accept or decline\./, "")
        .trim(),
      url: urlMatch[1],
    };
  }
  const legacyMatch = text.match(
    /handoff of .+? Brief, (\d{4})-(\d{2})-(\d{2})/
  );
  if (legacyMatch) {
    return {
      cleanText: text
        .replace(/\s*Open the brief to review the reports and accept or decline\./, "")
        .trim(),
      url: `/daily-brief?date=${Number(legacyMatch[3])}-${Number(
        legacyMatch[2]
      )}-${legacyMatch[1]}`,
    };
  }
  return null;
}

function ChatBubbleIcon() {
  return (
    <svg
      className={styles.triggerIcon}
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M15.75 8.625C15.7526 9.6149 15.5213 10.5914 15.075 11.475C14.5458 12.5338 13.7323 13.4244 12.7256 14.047C11.7189 14.6696 10.5588 14.9995 9.375 15C8.3851 15.0026 7.40859 14.7713 6.525 14.325L2.25 15.75L3.675 11.475C3.2287 10.5914 2.99742 9.6149 3 8.625C3.00046 7.4412 3.33039 6.28108 3.95299 5.27439C4.57559 4.2677 5.46618 3.45418 6.525 2.925C7.40859 2.4787 8.3851 2.24742 9.375 2.25H9.75C11.3132 2.33624 12.7898 2.99607 13.8969 4.10313C15.0039 5.21019 15.6638 6.68675 15.75 8.25V8.625Z"
        stroke="currentColor"
        strokeWidth="1.66667"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BroadcastIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M12.75 15.75V14.25C12.75 13.4544 12.4339 12.6913 11.8713 12.1287C11.3087 11.5661 10.5456 11.25 9.75 11.25H4.5C3.70435 11.25 2.94129 11.5661 2.37868 12.1287C1.81607 12.6913 1.5 13.4544 1.5 14.25V15.75"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="7.125" cy="5.625" r="3" stroke="currentColor" strokeWidth="1.6" />
      <path d="M14.25 5.25V9.75M12 7.5H16.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M1.5 9C1.5 9 4.2 4.5 9 4.5C13.8 4.5 16.5 9 16.5 9C16.5 9 13.8 13.5 9 13.5C4.2 13.5 1.5 9 1.5 9Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="9" r="2.25" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M8.25 14.25C11.5637 14.25 14.25 11.5637 14.25 8.25C14.25 4.93629 11.5637 2.25 8.25 2.25C4.93629 2.25 2.25 4.93629 2.25 8.25C2.25 11.5637 4.93629 14.25 8.25 14.25Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15.75 15.75L12.4875 12.4875"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <path
        d="M4.5 4.5L13.5 13.5M13.5 4.5L4.5 13.5"
        stroke="currentColor"
        strokeWidth="1.66667"
        strokeLinecap="round"
      />
    </svg>
  );
}

export const sendMessageGlobal = async (
  message: NewMessage,
  from_user: User,
  to_user: User | undefined,
  successMessage?: string
) => {
  const chatRes = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message),
  });
  if (!chatRes.ok) {
    console.error("Error while sending message");
    return;
  }
  if (successMessage) toast.success(successMessage);
  if (!to_user) return;
  await fetch("/api/email", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      from_user_name: from_user.name,
      to_user_email: to_user.email,
      to_user_name: to_user.name,
      message: message.text,
    }),
  });
};

const Chat = ({
  openChat,
  setOpenChat,
  class_name,
  expanded = false,
  variant,
}: {
  openChat: boolean;
  setOpenChat: Dispatch<SetStateAction<boolean>>;
  class_name?: string;
  expanded?: boolean;
  variant?: "sidebar" | "drawer" | "floating";
}) => {
  const t = useTranslations("chat");
  const locale = useLocale();
  const isEs = locale.startsWith("es");
  const dateLocale = isEs ? es : enUS;
  const chatTimeFormat = isEs ? "HH:mm, dd-MM-yyyy" : "hh:mm aa, MM-dd-yyyy";
  const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;

  const isFloating =
    variant === "floating" || Boolean(class_name?.includes("mobile_chat"));
  const isDrawer = variant === "drawer";

  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const meUser = useUser();

  const [chats, setChats] = useState<Message[]>([]);
  const [users, setUsers] = useState<UserForChat[]>([]);
  const [usersForSendMessageToGroup, setUsersForSendMessageToGroup] = useState<
    UserForChat[]
  >([]);
  const [messages, setMessages] = useState<Message[]>([]);

  const messagesRef = useRef<HTMLDivElement>(null);
  const chatsRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const userScrolledRef = useRef(false);
  const initialScrollRef = useRef(true);
  const previousMessageIdsRef = useRef<Set<string>>(new Set());
  const selectedUserIdRef = useRef<string | null>(null);
  const loadingFalseNextRef = useRef(false);

  const [reloadChats, setReloadChats] = useState(0);
  const [reloadMessages, setReloadMessages] = useState(0);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [messageText, setMessageText] = useState("");
  const [seeUserMessageAs, setSeeUserMessageAs] = useState<User>(meUser);

  const [showSendMessageToAll, setShowSendMessageToAll] = useState(false);
  const [groupMessageText, setGroupMessageText] = useState("");
  const [scrollChats, setScrollChats] = useState(0);

  useEffect(() => {
    selectedUserIdRef.current = selectedUserId;
  }, [selectedUserId]);

  const sendMessage = async (
    message: NewMessage,
    fromUser: User,
    toUser: User | undefined
  ) => {
    const chatRes = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    if (!chatRes.ok) {
      toast.error(t("toast.sendError"));
      return;
    }
    setMessageText("");
    setReloadChats((prev) => prev + 1);
    setReloadMessages((prev) => prev + 1);
    if (!toUser) return;
    await fetch("/api/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from_user_name: fromUser.name,
        to_user_email: toUser.email,
        to_user_name: toUser.name,
        message: message.text,
      }),
    });
  };

  const updateMessage = async (message: Message) => {
    await fetch("/api/chat", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    }).catch(() => {});
  };

  const sendMessageToGroup = async () => {
    const recipientIds = usersForSendMessageToGroup
      .filter((u) => u.sendMessageToGroupSelected)
      .map((u) => u.id);
    const chatsRes = await fetch("/api/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: seeUserMessageAs.id,
        text: `INFO: ${groupMessageText || "-"}`,
        timestamp: new Date(),
        users_ids: recipientIds,
      }),
    });
    if (!chatsRes.ok) {
      toast.error(t("toast.groupError"));
      return;
    }
    setReloadChats((prev) => prev + 1);
    setReloadMessages((prev) => prev + 1);
    const chatsJson = await chatsRes.json();
    toast.success(t("toast.groupSuccess", { count: chatsJson.rows.length }));
    setGroupMessageText("");
    setShowSendMessageToAll(false);
  };

  const openChatById = (id: string) => {
    initialScrollRef.current = true;
    shouldAutoScrollRef.current = true;
    previousMessageIdsRef.current = new Set();
    userScrolledRef.current = false;

    setSelectedUserId(id);
    setLoading(true);

    const unreadMessages = chats.filter(
      (message) =>
        message.from_user === id &&
        message.to_user === seeUserMessageAs.id &&
        message.read === false
    );

    if (unreadMessages.length > 0) {
      const unreadIds = new Set(unreadMessages.map((message) => message.id));
      setChats((prev) =>
        prev.map((message) =>
          unreadIds.has(message.id) ? { ...message, read: true } : message
        )
      );
      setMessages((prev) =>
        prev.map((message) =>
          unreadIds.has(message.id) ? { ...message, read: true } : message
        )
      );
      void Promise.all(
        unreadMessages.map((message) => updateMessage({ ...message, read: true }))
      );
    }
  };

  useLayoutEffect(() => {
    const container = messagesRef.current;
    if (!container || loading) return;

    const currentIds = new Set(messages.map((message) => String(message.id)));
    const hasNewMessage = messages.some(
      (message) => !previousMessageIdsRef.current.has(String(message.id))
    );

    if (initialScrollRef.current) {
      container.scrollTop = container.scrollHeight;
      initialScrollRef.current = false;
      shouldAutoScrollRef.current = true;
    } else if (hasNewMessage && shouldAutoScrollRef.current) {
      container.scrollTop = container.scrollHeight;
    }

    previousMessageIdsRef.current = currentIds;
  }, [messages, loading]);

  useEffect(() => {
    if (!selectedUserId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(
          `/api/chat?id_1=${encodeURIComponent(seeUserMessageAs.id)}` +
            `&id_2=${encodeURIComponent(selectedUserId)}`
        );
        if (!res.ok) return;
        const data: Message[] = await res.json();
        if (!cancelled) setMessages(data);
      } catch {
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    const timer = Promise.resolve().then(load);
    void timer;
    return () => {
      cancelled = true;
    };
  }, [selectedUserId, seeUserMessageAs.id, reloadMessages]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [chatRes, usersRes] = await Promise.all([
        fetch(`/api/chats?id=${seeUserMessageAs.id}`),
        fetch("/api/users"),
      ]);
      if (!chatRes.ok || !usersRes.ok || cancelled) return;

      const chatData: Message[] = await chatRes.json();
      const rawUsers: UserForChat[] = await usersRes.json();
      if (cancelled) return;

      let usersData = rawUsers
        .filter(
          (filterUser: UserForChat) =>
            filterUser.id !== seeUserMessageAs.id && filterUser.archived !== true
        )
        .sort((a: UserForChat, b: UserForChat) => {
          const aChat = chatData.find(
            (message: Message) =>
              (message.to_user === a.id &&
                message.from_user === seeUserMessageAs.id) ||
              (message.from_user === a.id &&
                message.to_user === seeUserMessageAs.id)
          );
          const bChat = chatData.find(
            (message: Message) =>
              (message.to_user === b.id &&
                message.from_user === seeUserMessageAs.id) ||
              (message.from_user === b.id &&
                message.to_user === seeUserMessageAs.id)
          );
          const diff =
            (bChat?.timestamp ? new Date(bChat.timestamp).getTime() : 0) -
            (aChat?.timestamp ? new Date(aChat.timestamp).getTime() : 0);
          return diff !== 0 ? diff : a.name.localeCompare(b.name);
        });

      const currentSelectedId = selectedUserIdRef.current;
      if (currentSelectedId) {
        usersData = usersData.map((u: UserForChat) =>
          u.id === currentSelectedId ? { ...u, open: true } : u
        );
      }

      setUsers(usersData);
      setUsersForSendMessageToGroup((prev) =>
        prev.length === 0
          ? usersData.map((u) => ({ ...u, sendMessageToGroupSelected: true }))
          : prev
      );
      setChats(chatData);

      if (loadingFalseNextRef.current) {
        setLoading(false);
        loadingFalseNextRef.current = false;
      }
    };

    const timer = Promise.resolve().then(load);
    void timer;
    return () => {
      cancelled = true;
    };
  }, [reloadChats, seeUserMessageAs.id]);

  useEffect(() => {
    requestAnimationFrame(() => {
      if (chatsRef.current) {
        chatsRef.current.scrollTop = 0;
      }
    });
  }, [scrollChats]);

  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setReloadChats((prev) => prev + 1);
      if (selectedUserId !== null) {
        setReloadMessages((prev) => prev + 1);
      }
    }, 10000);
    return () => clearInterval(interval);
  }, [openChat, selectedUserId]);

  useEffect(() => {
    if (!openChat) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !showSendMessageToAll) {
        setOpenChat(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [openChat, showSendMessageToAll, setOpenChat]);

  const latestMessageByUser = useMemo(() => {
    const map = new Map<string, Message>();
    const sorted = [...chats].sort(
      (a, b) =>
        new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    for (const message of sorted) {
      const otherUserId =
        message.from_user === seeUserMessageAs.id
          ? message.to_user
          : message.from_user;
      if (!map.has(otherUserId)) {
        map.set(otherUserId, message);
      }
    }
    return map;
  }, [chats, seeUserMessageAs.id]);

  const unreadCount = useMemo(
    () =>
      chats.filter(
        (message: Message) =>
          message.to_user === seeUserMessageAs.id &&
          message.from_user !== seeUserMessageAs.id &&
          message.read === false
      ).length,
    [chats, seeUserMessageAs.id]
  );

  const selectedPeer = users.find((u) => u.id === selectedUserId);

  const renderMessagePreview = (lastMessage?: Message) => {
    if (!lastMessage) return "";
    const fileAttachment = parseFileAttachment(lastMessage.text ?? "");
    if (fileAttachment) return fileAttachment.file_name;
    if (isBlobLink(lastMessage.text ?? "")) return t("messages.image");
    return parseBriefLink(lastMessage.text ?? "")?.cleanText ?? lastMessage.text ?? "";
  };

  return (
    <div className={`${styles.root} ${isFloating ? styles.floatingRoot : ""}`}>
      {isFloating ? (
        <button
          type="button"
          onClick={() => setOpenChat((prev) => !prev)}
          className={`${styles.floatingBtn} ${
            unreadCount > 0 && !openChat ? styles.floatingUnread : ""
          }`}
          aria-label={t("header.messages")}
        >
          <ChatBubbleIcon />
        </button>
      ) : isDrawer ? (
        <button
          type="button"
          onClick={() => setOpenChat((prev) => !prev)}
          className={`${styles.drawerTrigger} ${
            openChat ? styles.drawerTriggerActive : unreadCount > 0 ? styles.triggerUnread : ""
          }`}
        >
          <ChatBubbleIcon />
          <span>{t("header.messages")}</span>
          {unreadCount > 0 && (
            <span className={styles.unreadCountBadge}>{unreadCount}</span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpenChat((prev) => !prev)}
          aria-label={t("header.messages")}
          aria-expanded={openChat}
          className={`${styles.sidebarTrigger} ${
            expanded ? styles.sidebarTriggerExpanded : ""
          } ${openChat ? styles.sidebarTriggerActive : unreadCount > 0 ? styles.triggerUnread : ""}`}
        >
          <ChatBubbleIcon />
          {expanded ? (
            <>
              <span className={styles.triggerLabel}>{t("header.messages")}</span>
              {unreadCount > 0 && (
                <span className={styles.unreadCountBadge}>{unreadCount}</span>
              )}
            </>
          ) : (
            <span className={styles.tooltip} role="tooltip">
              {t("header.messages")}
            </span>
          )}
        </button>
      )}

      {openChat && (
        <>
          <div
            className={styles.backdrop}
            onClick={() => setOpenChat(false)}
            aria-hidden="true"
          />
          <section
            className={`${styles.panel} ${
              expanded ? styles.panelFromExpanded : ""
            }`}
            aria-label={t("header.messages")}
          >
            <header className={styles.panelHeader}>
              <div className={styles.panelHeaderLeft}>
                {selectedUserId ? (
                  <div className={styles.viewingAsBar}>
                    {seeUserMessageAs.id !== meUser.id && (
                      <>
                        <UserCircle
                          user_name={seeUserMessageAs.name}
                          size={24}
                          round
                        />
                        <span className={`${styles.viewingAsName} rr-mask`}>
                          {seeUserMessageAs.name}
                        </span>
                        <span className={styles.viewingAsLabel}>
                          {t("header.and")}
                        </span>
                      </>
                    )}
                    <UserCircle
                      user_name={selectedPeer?.name ?? ""}
                      size={26}
                      round
                    />
                    <h3 className={`${styles.panelTitle} rr-mask`}>
                      {selectedPeer?.name ?? t("header.messages")}
                    </h3>
                  </div>
                ) : seeUserMessageAs.id !== meUser.id ? (
                  <div className={styles.viewingAsBar}>
                    <span className={styles.viewingAsLabel}>
                      {t("header.viewingAs")}
                    </span>
                    <UserCircle
                      user_name={seeUserMessageAs.name}
                      size={24}
                      round
                    />
                    <span className={`${styles.viewingAsName} rr-mask`}>
                      {seeUserMessageAs.name}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setLoading(true);
                        setSeeUserMessageAs(meUser);
                        loadingFalseNextRef.current = true;
                        setReloadChats((prev) => prev + 1);
                      }}
                    >
                      {t("header.exit")}
                    </Button>
                  </div>
                ) : (
                  <h3 className={styles.panelTitle}>{t("header.allMessages")}</h3>
                )}
              </div>

              <div className={styles.headerActions}>
                {meUser.permissions.send_messages_to_all === true &&
                  !selectedUserId &&
                  seeUserMessageAs.id === meUser.id && (
                    <button
                      type="button"
                      className={styles.iconBtn}
                      title={t("group.placeholder")}
                      aria-label={t("group.placeholder")}
                      onClick={() => {
                        setUsersForSendMessageToGroup(
                          users.map((u: UserForChat) => ({
                            ...u,
                            sendMessageToGroupSelected: true,
                          }))
                        );
                        setGroupMessageText("");
                        setShowSendMessageToAll(true);
                      }}
                    >
                      <BroadcastIcon />
                    </button>
                  )}
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => setOpenChat(false)}
                  aria-label={t("header.close")}
                >
                  <CloseIcon />
                </button>
              </div>
            </header>

            {selectedUserId ? (
              <div className={styles.threadContainer}>
                <div className={styles.threadSubbar}>
                  <button
                    type="button"
                    className={styles.backBtn}
                    onClick={() => {
                      setMessageText("");
                      setSelectedUserId(null);
                      setScrollChats((prev) => prev + 1);
                    }}
                  >
                    {t("header.back")}
                  </button>
                </div>

                {loading ? (
                  <div className={styles.loaderBox}>
                    <Loader />
                  </div>
                ) : (
                  <div
                    className={styles.messagesArea}
                    ref={messagesRef}
                    onWheel={() => {
                      userScrolledRef.current = true;
                    }}
                    onTouchMove={() => {
                      userScrolledRef.current = true;
                    }}
                    onMouseDown={() => {
                      userScrolledRef.current = true;
                    }}
                    onScroll={() => {
                      const container = messagesRef.current;
                      if (!container || !userScrolledRef.current) return;
                      shouldAutoScrollRef.current =
                        container.scrollHeight -
                          container.scrollTop -
                          container.clientHeight <
                        100;
                    }}
                  >
                    {messages.length > 0 ? (
                      messages.map((message: Message) => {
                        const isMine = message.from_user === seeUserMessageAs.id;
                        const attachment = parseFileAttachment(message.text);
                        const briefLink = parseBriefLink(message.text);

                        return (
                          <div
                            key={message.id}
                            className={`${styles.bubble} ${
                              isMine ? styles.bubbleRight : styles.bubbleLeft
                            }`}
                          >
                            {isBlobLink(message.text) || attachment !== null ? (
                              attachment === null ? (
                                <img
                                  src={getImageUrl(message.text)}
                                  alt={t("messages.image")}
                                  className={styles.messageImage}
                                  onLoad={() => {
                                    requestAnimationFrame(() => {
                                      const container = messagesRef.current;
                                      if (
                                        !container ||
                                        !shouldAutoScrollRef.current
                                      ) {
                                        return;
                                      }
                                      container.scrollTop =
                                        container.scrollHeight;
                                    });
                                  }}
                                />
                              ) : (
                                <a
                                  href={`/api/download?url=${encodeURIComponent(
                                    attachment.url
                                  )}&name=${encodeURIComponent(
                                    attachment.file_name
                                  )}`}
                                  className={styles.downloadLink}
                                >
                                  {attachment.file_name || t("messages.file")}
                                  <br />
                                  {t("messages.download")}
                                </a>
                              )
                            ) : briefLink !== null ? (
                              <div>
                                <div className={styles.messageText}>
                                  {briefLink.cleanText}
                                </div>
                                <button
                                  type="button"
                                  className={styles.briefBtn}
                                  onClick={() => {
                                    setOpenChat(false);
                                    if (briefLink.url) {
                                      window.location.href = briefLink.url;
                                    }
                                  }}
                                >
                                  {t("messages.openBrief")} ➯
                                </button>
                              </div>
                            ) : (
                              <div className={styles.messageText}>
                                {message.text}
                              </div>
                            )}
                            <span className={styles.messageTime}>
                              {format(
                                new Date(message.timestamp),
                                chatTimeFormat,
                                { locale: dateLocale }
                              )}
                            </span>
                          </div>
                        );
                      })
                    ) : (
                      <p className={styles.emptyMessages}>{t("messages.empty")}</p>
                    )}
                  </div>
                )}

                {seeUserMessageAs.id === meUser.id && (
                  <div className={styles.composer}>
                    <input
                      type="text"
                      className={styles.composerInput}
                      value={messageText}
                      placeholder={t("messages.inputPlaceholder")}
                      onChange={(e) => setMessageText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && messageText.trim()) {
                          void sendMessage(
                            {
                              text: messageText,
                              from_user: seeUserMessageAs.id,
                              to_user: selectedPeer?.id ?? "",
                              timestamp: new Date(),
                            },
                            meUser,
                            selectedPeer
                          );
                        }
                      }}
                    />
                    <ImageUploader
                      send_url_to={(url: string) => {
                        if (url) {
                          void sendMessage(
                            {
                              text: url,
                              from_user: seeUserMessageAs.id,
                              to_user: selectedPeer?.id ?? "",
                              timestamp: new Date(),
                            },
                            meUser,
                            selectedPeer
                          );
                        }
                      }}
                    />
                    <FileUploader
                      send_url_to={(url: string, fileName: string) => {
                        if (url) {
                          void sendMessage(
                            {
                              text: JSON.stringify({ url, file_name: fileName }),
                              from_user: seeUserMessageAs.id,
                              to_user: selectedPeer?.id ?? "",
                              timestamp: new Date(),
                            },
                            meUser,
                            selectedPeer
                          );
                        }
                      }}
                    />
                    <Button
                      variant="primary"
                      size="md"
                      disabled={!messageText.trim()}
                      onClick={() => {
                        if (!messageText.trim()) return;
                        void sendMessage(
                          {
                            text: messageText,
                            from_user: seeUserMessageAs.id,
                            to_user: selectedPeer?.id ?? "",
                            timestamp: new Date(),
                          },
                          meUser,
                          selectedPeer
                        );
                      }}
                    >
                      {t("messages.send")}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className={styles.searchWrap}>
                  <div className={styles.searchField}>
                    <span className={styles.searchIcon}>
                      <SearchIcon />
                    </span>
                    <input
                      type="text"
                      className={styles.searchInput}
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      placeholder={t("list.filterPlaceholder")}
                    />
                  </div>
                </div>

                {loading ? (
                  <div className={styles.loaderBox}>
                    <Loader />
                  </div>
                ) : (
                  <div className={styles.chatList} ref={chatsRef}>
                    {users
                      .filter(
                        (u) =>
                          filter === "" ||
                          u.name.toLowerCase().includes(filter.toLowerCase())
                      )
                      .map((u: UserForChat) => {
                        const lastMessage = latestMessageByUser.get(u.id);
                        const latestIncoming = chats.find(
                          (m: Message) =>
                            m.to_user === seeUserMessageAs.id &&
                            m.from_user === u.id
                        );
                        const isUnread =
                          Boolean(latestIncoming) && latestIncoming?.read !== true;

                        return (
                          <div key={u.id} className={styles.chatRow}>
                            {seeUserMessageAs.id === meUser.id &&
                              meUser.permissions.see_other_employees_messages ===
                                true && (
                                <button
                                  type="button"
                                  className={styles.inspectBtn}
                                  title={t("list.inspectTitle")}
                                  aria-label={t("list.inspectTitle")}
                                  onClick={() => {
                                    setLoading(true);
                                    setSeeUserMessageAs(u);
                                    loadingFalseNextRef.current = true;
                                  }}
                                >
                                  <EyeIcon />
                                </button>
                              )}

                            <button
                              type="button"
                              className={styles.chatRowBtn}
                              onClick={() => openChatById(u.id)}
                            >
                              <span className={styles.avatarWrap}>
                                <UserCircle user_name={u.name} size={32} round />
                                {isUnread && <span className={styles.rowUnreadDot} />}
                              </span>
                              <span className={styles.chatRowBody}>
                                <span className={styles.chatRowTop}>
                                  <span
                                    className={`${styles.chatUserName} rr-mask`}
                                  >
                                    {u.name}
                                  </span>
                                  {lastMessage && (
                                    <span className={styles.chatTimestamp}>
                                      {format(
                                        new Date(lastMessage.timestamp),
                                        chatTimeFormat,
                                        { locale: dateLocale }
                                      )}
                                    </span>
                                  )}
                                </span>
                                <span
                                  className={`${styles.chatPreview} ${
                                    isUnread ? styles.chatPreviewUnread : ""
                                  }`}
                                >
                                  {renderMessagePreview(lastMessage)}
                                </span>
                              </span>
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}

      <Modal
        open={showSendMessageToAll}
        onClose={() => setShowSendMessageToAll(false)}
        title={t("header.allMessages")}
        footer={
          <>
            <Button
              variant="secondary"
              size="md"
              onClick={() => setShowSendMessageToAll(false)}
            >
              {t("group.cancel")}
            </Button>
            <Button
              variant="primary"
              size="md"
              onClick={() => void sendMessageToGroup()}
            >
              {t("group.send")}
            </Button>
          </>
        }
      >
        {loading ? (
          <div className={styles.loaderBox}>
            <Loader />
          </div>
        ) : (
          <div className={styles.groupStack}>
            <p className={styles.groupSubtitle}>
              {t.rich("group.title", { strong })}{" "}
              {t.rich("group.subtitle", { strong })}
            </p>
            <div className={styles.groupPickerHeader}>
              <span className={styles.groupPickerLabel}>
                {t("group.selectEmployees")}
              </span>
              <div className={styles.groupPickerActions}>
                <button
                  type="button"
                  className={styles.groupActionLink}
                  onClick={() =>
                    setUsersForSendMessageToGroup((prev) =>
                      prev.map((u) => ({
                        ...u,
                        sendMessageToGroupSelected: false,
                      }))
                    )
                  }
                >
                  {t("group.clear")}
                </button>
              </div>
            </div>
            <div className={styles.groupUsersGrid}>
              {usersForSendMessageToGroup.map((u: UserForChat) => (
                <label
                  key={`sendMessageToGroupSelected_${u.id}`}
                  className={styles.groupUserCheck}
                >
                  <input
                    type="checkbox"
                    checked={u.sendMessageToGroupSelected ?? true}
                    onChange={(e) =>
                      setUsersForSendMessageToGroup((prev) =>
                        prev.map((localUser) =>
                          localUser.id === u.id
                            ? {
                                ...localUser,
                                sendMessageToGroupSelected: e.target.checked,
                              }
                            : localUser
                        )
                      )
                    }
                  />
                  <span className="rr-mask">{u.name}</span>
                </label>
              ))}
            </div>
            <textarea
              className={styles.groupTextarea}
              value={groupMessageText}
              onChange={(e) => setGroupMessageText(e.target.value)}
              placeholder={t("group.placeholder")}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};

export default Chat;
