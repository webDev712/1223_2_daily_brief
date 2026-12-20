"use client";

import { toast } from "sonner";
import { signIn, signOut } from "next-auth/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "../src/ui/Button";
import { Field, Input, Select } from "../src/ui/Input";
import type { Plan } from "@/lib/types";
import styles from "./Purchase.module.css";

export type Offer = Pick<Plan, "id" | "name" | "price" | "max_users"> & {
    billing_interval: string;
    trial_days: number;
};

const benefits = [
    "Daily briefs and scheduled reports",
    "Shift assignments and handoffs",
    "Task tracking and follow-up",
    "Department dashboards and history",
    "Team chat and file sharing",
];

export function useGoogleStart() {
    const dialog = useRef<HTMLDialogElement>(null);
    const pending = useRef<number | null>(null);

    function reset() {
        if (pending.current !== null) window.clearTimeout(pending.current);
        pending.current = null;
        dialog.current?.close();
    }

    useEffect(() => {
        const restore = (event: PageTransitionEvent) => { if (event.persisted) reset(); };
        window.addEventListener("pageshow", restore);
        return () => {
            window.removeEventListener("pageshow", restore);
            reset();
        };
    }, []);

    async function openGoogle(redirectTo: string, chooseAccount = false) {
        if (pending.current !== null || !dialog.current) return;
        dialog.current.showModal();
        const fail = () => {
            reset();
            toast.error("Couldn’t open Google sign-in. Please try again.");
        };
        const attempt = window.setTimeout(fail, 30000);
        pending.current = attempt;
        try {
            const result = await signIn("google", { redirectTo, redirect: false }, chooseAccount ? { prompt: "select_account" } : undefined);
            if (pending.current !== attempt) return;
            if (!result?.ok || result.error || !result.url) return fail();
            window.location.assign(result.url);
        } catch {
            if (pending.current === attempt) fail();
        }
    }

    const progress = (
        <dialog ref={dialog} className={styles.googleProgress} aria-label="Google sign-in" onCancel={reset}>
            <div role="status">
                <span className="spinner-border spinner-border-sm" aria-hidden="true" />
                Opening Google sign-in…
            </div>
        </dialog>
    );
    function startGoogle(planId?: string) {
        return openGoogle(planId ? `/landing?plan=${encodeURIComponent(planId)}` : "/landing?view=setup", true);
    }

    return { startGoogle, loginGoogle: () => openGoogle("/landing?view=setup"), resumeGoogle: () => openGoogle("/reports"), progress };
}

function Details({ plan }: { plan: Offer }) {
    return (
        <>
            <div className={styles.price}>
                <strong>${Number(plan.price).toFixed(2)}</strong>
                <span>/ {plan.billing_interval === "year" ? "year" : "month"}</span>
            </div>
            <div className={styles.capacity}>Up to {plan.max_users} users</div>
            {plan.trial_days > 0 && <div className={styles.trial}>{plan.trial_days} days free before billing starts</div>}
            <ul className={styles.features}>
                {benefits.map(item => <li key={item}>{item}</li>)}
            </ul>
        </>
    );
}

function recommendedPlan(plans: Offer[]) {
    return plans.length >= 3 ? plans[Math.floor((plans.length - 1) / 2)] : undefined;
}

export function PlanCards({ plans, startGoogle }: { plans: Offer[]; startGoogle: (planId: string) => void }) {
    const recommended = recommendedPlan(plans);
    if (!plans.length) return <p className={styles.empty}>Plans are temporarily unavailable.</p>;
    return (
        <div className={styles.cards}>
            {plans.map(plan => (
                <article key={plan.id} className={styles.card}>
                    <div className={styles.title}>
                        {plan.name}
                        {plan === recommended && <span className={styles.badge}>Recommended</span>}
                    </div>
                    <Details plan={plan} />
                    <Button variant="primary" onClick={() => startGoogle(plan.id)}>Get started with Google</Button>
                </article>
            ))}
        </div>
    );
}

function Frame({ children }: { children: React.ReactNode }) {
    return (
        <main className={styles.page}>
            <div className={styles.brand}>Daily Brief</div>
            {children}
        </main>
    );
}

export function Setup({ identity, plans, canceled, planId, available }: {
    available: boolean;
    identity: { name: string; email: string };
    plans: Offer[];
    canceled: boolean;
    planId?: string;
}) {
    const { startGoogle, progress } = useGoogleStart();
    const [selected, setSelected] = useState(planId || "");
    const company = useRef<HTMLInputElement>(null);
    const owner = useRef<HTMLInputElement>(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const recommended = recommendedPlan(plans);
    const plan = plans.find(item => item.id === selected) ?? recommended ?? plans[0];

    useEffect(() => {
        if (!canceled) return;
        try {
            const draft = sessionStorage.getItem("dailybrief.checkout");
            sessionStorage.removeItem("dailybrief.checkout");
            if (!draft || !company.current || !owner.current) return;
            const fields = JSON.parse(draft);
            if (fields.email === identity.email) {
                company.current.value = fields.companyName;
                owner.current.value = fields.adminName;
            }
        } catch {
            return;
        }
    }, [canceled, identity.email]);

    async function pay(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || !plan || !available) return;
        const companyName = company.current?.value.trim();
        const adminName = owner.current?.value.trim();
        if (!companyName || !adminName) {
            setError("Enter a company name and your name.");
            return;
        }
        setBusy(true);
        setError("");
        try {
            const response = await fetch("/api/stripe/create-checkout", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ companyName, adminName, planId: plan.id }),
                signal: AbortSignal.timeout(30000),
            });
            const result = await response.json();
            if (response.ok && result.url) {
                try {
                    sessionStorage.setItem("dailybrief.checkout", JSON.stringify({ companyName, adminName, email: identity.email }));
                } catch {
                    setError("If you cancel checkout, you may need to enter your details again.");
                }
                window.location.assign(result.url);
                return;
            }
            setError(result.error || "Could not open the payment page. Please try again.");
        } catch {
            setError("Could not reach checkout. Please try again.");
        }
        setBusy(false);
    }

    return (
        <Frame>
            <div className={styles.notice}>
                <button type="button" disabled={busy} onClick={() => window.location.replace("/landing")}>← Back to home</button>
                <p>No Daily Brief account found for <strong className="rr-mask">{identity.email}</strong>.</p>
                <button type="button" disabled={busy} onClick={() => startGoogle(plan?.id)}>Switch Google account</button>
            </div>
            <h1>Create a new company</h1>
            <form className={styles.setup} onSubmit={pay}>
                <section className={styles.details}>
                    <h2>Company details</h2>
                    <Field label="Company name">
                        <Input required maxLength={100} autoComplete="organization" ref={company} defaultValue="My Company" disabled={busy} />
                    </Field>
                    <Field label="Your name">
                        <Input required maxLength={100} autoComplete="name" className="rr-private" ref={owner} defaultValue={identity.name} disabled={busy} />
                    </Field>
                    <div className={styles.account}>
                        <span>Google account · Owner</span>
                        <strong className="rr-mask">{identity.email}</strong>
                    </div>
                    <button type="button" disabled={busy} onClick={() => signOut({ redirectTo: "/landing" })}>Sign out and return</button>
                </section>
                <section className={styles.summary}>
                    {plan ? <>
                        <Field label={plan === recommended ? "Your plan · Recommended" : "Your plan"}>
                            <Select disabled={busy} value={plan.id} onChange={e => setSelected(e.target.value)}>
                                {plans.map(item => <option key={item.id} value={item.id}>{item.name} · Up to {item.max_users} users</option>)}
                            </Select>
                        </Field>
                        <Details plan={plan} />
                        {canceled && !error && <p role="status">Checkout canceled. You can review your details and try again.</p>}
                        {error && <p className={styles.error} role="alert">{error}</p>}
                        {!available && <p role="status">Checkout is temporarily unavailable. Please try again later.</p>}
                        <Button type="submit" variant="primary" disabled={busy || !available}>{busy ? "Opening payment page…" : "Continue to payment"}</Button>
                    </> : <p role="alert">Plans are temporarily unavailable. Please try again later.</p>}
                </section>
            </form>
            {progress}
        </Frame>
    );
}

export function CheckoutReturn({ sessionId }: { sessionId: string }) {
    const { progress, resumeGoogle } = useGoogleStart();
    const [attempt, setAttempt] = useState(0);
    const [message, setMessage] = useState("");
    useEffect(() => {
        try {
            sessionStorage.removeItem("dailybrief.checkout");
        } catch {
            console.warn("Checkout storage unavailable");
        }
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        async function check(count: number) {
            try {
                const response = await fetch("/api/stripe/checkout-status?session_id=" + encodeURIComponent(sessionId), {
                    method: "POST",
                    signal: AbortSignal.timeout(10000),
                });
                const result = await response.json();
                if (stopped) return;
                if (response.ok && result.ready) {
                    window.location.replace("/reports");
                    return;
                }
                if (response.status === 401) {
                    setMessage("Sign in with the Google account you used at checkout to open your reports.");
                    return;
                }
                if (response.ok && count < 24) {
                    timer = setTimeout(() => check(count + 1), 2000);
                    return;
                }
            } catch {
                if (stopped) return;
            }
            setMessage("We couldn’t confirm your workspace yet. Check again in a moment. You don’t need to pay again.");
        }
        void check(0);
        return () => { stopped = true; clearTimeout(timer); };
    }, [sessionId, attempt]);

    return (
        <Frame>
            {progress}
            <section className={styles.result} role="status">
                <h1>{message ? "Check your workspace" : "Setting up your workspace…"}</h1>
                <p>{message || "Waiting for payment confirmation. Reports will open automatically."}</p>
                {message && <>
                    <Button variant="primary" onClick={() => { setMessage(""); setAttempt(n => n + 1); }}>Check again</Button>
                    <Button onClick={resumeGoogle}>Sign in with Google</Button>
                </>}
            </section>
        </Frame>
    );
}
