CREATE TABLE IF NOT EXISTS public.push_subscription (
    endpoint text PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES public.website_user(id) ON DELETE CASCADE,
    company_id uuid NOT NULL REFERENCES public.company(id) ON DELETE CASCADE,
    p256dh text NOT NULL,
    auth_secret text NOT NULL,
    locale text NOT NULL
);

CREATE INDEX IF NOT EXISTS push_subscription_company_user_idx
    ON public.push_subscription (company_id, user_id);
