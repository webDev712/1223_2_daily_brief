import { NextResponse } from "next/server";
import sql from "@/lib/db";
import { auth } from "@/auth";
import { scheduleNotifications } from "@/lib/notifications";


export async function GET(request: Request) {
    const {searchParams} = new URL(request.url);

    const id = searchParams.get('id');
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
        WITH ranked_messages AS (
            SELECT
                *,
                CASE
                    WHEN from_user = ${id} THEN to_user
                    ELSE from_user
                END AS other_user,
                ROW_NUMBER() OVER (
                    PARTITION BY
                        CASE
                            WHEN from_user = ${id} THEN to_user
                            ELSE from_user
                        END
                    ORDER BY timestamp DESC
                ) AS rn
            FROM chat
            WHERE (from_user = ${id}
                    OR to_user = ${id})
                        AND company_id = ${company_id}
        )
        SELECT *
        FROM ranked_messages
        WHERE rn = 1
        ORDER BY timestamp DESC;
    `;

    return NextResponse.json(rows);
}

export async function POST(request: Request) {
    try{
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
    
        const {id, text, timestamp, users_ids} = body;
    
        const rows = await sql`
        INSERT INTO chat (
            text,
            from_user,
            to_user,
            timestamp,
            read,
            company_id
        )
        SELECT
            ${text},
            ${id},
            id,
            ${timestamp},
            FALSE,
            ${company_id}
        FROM website_user
        WHERE id = ANY(${users_ids})
            AND company_id = ${company_id}
            AND archived IS NOT TRUE
        RETURNING id, to_user;`
        const recipientIds = rows.map((r: { to_user: string }) => String(r.to_user));
        if (recipientIds.length) {
            const [sender] = await sql`
                SELECT name FROM website_user WHERE id = ${id}::uuid AND company_id = ${company_id}::uuid LIMIT 1
            `;
            const senderName = String(sender?.name || session.user.name || "Team");
            const cleanBody = String(text ?? "").replace(/^INFO:\s*/i, "").trim() || "Team announcement";
            scheduleNotifications(company_id, [{
                eventKey: "chat_broadcast",
                recipientUserIds: recipientIds,
                actorUserId: String(id),
                title: `Team message from ${senderName}`,
                body: cleanBody.length > 260 ? `${cleanBody.slice(0, 257)}...` : cleanBody,
                emailSubject: `Daily Brief | Team message from ${senderName}`,
                ctaLabel: "Open Chat",
                url: `/daily-brief?open_chat=${encodeURIComponent(String(id))}`,
                tag: `chat_broadcast:${id}`,
                localized: {
                    en: {
                        title: `Team message from ${senderName}`,
                        body: cleanBody.length > 260 ? `${cleanBody.slice(0, 257)}...` : cleanBody,
                        emailSubject: `Daily Brief | Team message from ${senderName}`,
                        ctaLabel: "Open Chat",
                    },
                    es: {
                        title: `Mensaje grupal de ${senderName}`,
                        body: cleanBody.length > 260 ? `${cleanBody.slice(0, 257)}...` : cleanBody,
                        emailSubject: `Daily Brief | Mensaje grupal de ${senderName}`,
                        ctaLabel: "Abrir chat",
                    },
                },
            }]);
        }
        return NextResponse.json({success: true, rows})
    }
    catch(e){
        return NextResponse.json(
            { error: "Database Error" },
            { status: 500 }
        )
    }
    
}