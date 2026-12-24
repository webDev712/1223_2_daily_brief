import { getTranslations } from "next-intl/server";

export default async function UnderDevelopment() {
    const t = await getTranslations("Common");
    return (
        <main style={{textAlign: 'center', paddingTop: '40vh', width: '100vw', backgroundColor: 'black', color: 'white', height: '100vh', fontStyle: 'italic'}}>
            <h1>{t("underDevelopmentTitle")}</h1>
            <h1>{t("underDevelopmentSubtitle")}</h1>
        </main>
    );
}