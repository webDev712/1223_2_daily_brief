import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { auth } from "@/auth";
import { scheduleNotifications } from "@/lib/notifications";
import isBlobLink from "@/lib/img";

function formatChatPreview(text: unknown): string {
    const raw = typeof text === "string" ? text.trim() : "";
    if (!raw) return "New message";
    try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.file_name === "string" && parsed.file_name.trim()) {
            return `File: ${parsed.file_name.trim()}`;
        }
    } catch {}
    if (isBlobLink(raw)) return "Sent an image";
    return raw.length > 240 ? `${raw.slice(0, 237)}...` : raw;
}


export async function GET(request: Request) {
    const {searchParams} = new URL(request.url);

    const id_1 = searchParams.get('id_1');
    const id_2 = searchParams.get('id_2');
    const session = await auth();

    if (!session?.user) {
        return NextResponse.json(
            { error: "Unauthorized" },
            { status: 401 }
        );
    }

    const user_id = session.user.id;
    const company_id = session.user.company_id;
    const permissions = session.user.permissions;
            
    const rows = await sql`
        SELECT *
        FROM chat
        WHERE company_id = ${company_id} AND (
                (from_user = ${id_1} AND to_user = ${id_2})
                OR (from_user = ${id_2} AND to_user = ${id_1})
            )
        ORDER BY timestamp;
    `;

    return NextResponse.json(rows);
}

export async function POST(request: Request) {
    try {
        const body = await request.json();

        const session = await auth();

        if (!session?.user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = session.user.id;
        const company_id = session.user.company_id;
        const permissions = session.user.permissions;

        const {
            text,
            from_user,
            to_user,
            timestamp,
            skip_notification = false,
        } = body;

        const rows = await sql`
            INSERT INTO chat (
                text,
                from_user,
                to_user,
                timestamp,
                read,
                company_id
            )
            VALUES (
                ${text},
                ${from_user},
                ${to_user},
                ${timestamp},
                FALSE,
                ${company_id}
            )
            RETURNING id;
        `;

        if (!skip_notification && typeof to_user === "string" && to_user !== from_user) {
            const [sender] = await sql`
                SELECT name FROM website_user WHERE id = ${from_user}::uuid AND company_id = ${company_id}::uuid LIMIT 1
            `;
            const senderName = String(sender?.name || session.user.name || "Teammate");
            const preview = formatChatPreview(text);
            scheduleNotifications(company_id, [{
                eventKey: "chat_direct",
                recipientUserIds: [to_user],
                actorUserId: from_user,
                title: `New message from ${senderName}`,
                body: preview,
                emailSubject: `Daily Brief | New message from ${senderName}`,
                ctaLabel: "Reply in Chat",
                url: `/daily-brief?open_chat=${encodeURIComponent(String(from_user))}`,
                tag: `chat_direct:${from_user}`,
                emailCooldownKey: `chat_direct:${from_user}`,
                emailCooldownMinutes: 10,
                localized: {
                    en: {
                        title: `New message from ${senderName}`,
                        body: preview,
                        emailSubject: `Daily Brief | New message from ${senderName}`,
                        ctaLabel: "Reply in Chat",
                    },
                    es: {
                        title: `Nuevo mensaje de ${senderName}`,
                        body: preview,
                        emailSubject: `Daily Brief | Nuevo mensaje de ${senderName}`,
                        ctaLabel: "Responder en el chat",
                    },
                },
            }]);
        }

        return NextResponse.json({
            success: true,
            id: rows[0].id
        });

    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        );
    }
}


export async function PATCH(request: Request) {
    try {
        const session = await auth();

        if (!session?.user) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const user_id = session.user.id;
        const company_id = session.user.company_id;
        const permissions = session.user.permissions;
            const body = await request.json();

        const {
            id,
            text,
            from_user,
            to_user,
            timestamp,
            read
        } = body;

        const rows = await sql`
            UPDATE chat 
            SET text = ${text}, from_user = ${from_user}, to_user = ${to_user}, timestamp = ${timestamp}, read = ${read}, company_id = ${company_id}
            WHERE id = ${id} AND company_id = ${company_id};
        `;

        return NextResponse.json({
            success: true,
        });

    } catch (error) {
        console.error(error);

        return NextResponse.json(
            { error: "Database error" },
            { status: 500 }
        );
    }
}