import { redirect } from "next/navigation";
import { auth, getSignupIdentity } from "@/auth";
import { canStartCheckout, getStripeConfig } from "@/lib/platformStripe";
import sql from "@/lib/db";
import Landing, { SetupHistory } from "./Landing";
import { CheckoutReturn, Setup, type Offer } from "./Purchase";

export default async function LandingPage({ searchParams }: {
    searchParams: Promise<{ checkout?: string; session_id?: string; plan?: string; view?: string }>;
}) {
    const params = await searchParams;
    if (params.checkout === "success" && typeof params.session_id === "string") {
        return <CheckoutReturn sessionId={params.session_id} />;
    }

    const setup = params.view === "setup" || !!params.plan || params.checkout === "canceled";
    const identity = setup ? await getSignupIdentity() : null;
    if (setup && !identity && await auth()) redirect("/");
    const plans: Offer[] = await sql`
        SELECT id, name, price, max_users, billing_interval, COALESCE(trial_days, 0) AS trial_days
        FROM plan
        WHERE COALESCE(is_active, true) AND NULLIF(stripe_price_id, '') IS NOT NULL
        ORDER BY price ASC
    `;

    if (!identity) return <Landing plans={plans} />;
    const available = canStartCheckout(await getStripeConfig());
    return (
        <SetupHistory plans={plans}>
            <Setup available={available} identity={identity} plans={plans} canceled={params.checkout === "canceled"} planId={params.plan} />
        </SetupHistory>
    );
}
