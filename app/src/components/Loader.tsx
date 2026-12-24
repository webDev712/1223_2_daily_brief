"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";

interface LoaderProps {
    solid?: boolean;
    small?: boolean;
    block?: boolean;
    className?: string;
}

export default function Loader({ solid = false, small = false, block = false, className }: LoaderProps) {
    const t = useTranslations("Common");
    useEffect(() => {
        if (block) return;
        window.scrollTo(0, 0);
        const originalOverflow = 'auto';

        document.body.style.overflow = 'hidden';

        return () => {
            document.body.style.overflow = originalOverflow;
        };
    }, [block]);
    if (block) return <div className={"block-loader" + (small ? " is-small" : "") + (className ? ` ${className}` : "")} role="status" aria-label={t("loading")} aria-busy="true"><span /><span /><span /></div>;
    return (
        <div style={{
            position: 'absolute',
            top: 0,
            width: small ? '100%' : '100vw',
            height: small ? '100%' : '100vh',
            left: 0,
            backgroundColor: solid ? '#fff' : '#00000017',
            zIndex: 10000000000
        }}>
            <div className="spinner-border" role="status" style={{
                display: 'block',
                margin: small ? '50% auto auto auto' : '40vh auto auto auto'
            }}>
                <span className="sr-only">{t("loading")}</span>
            </div>
        </div>
    )
}
