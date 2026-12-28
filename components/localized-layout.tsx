import { I18nProvider } from "@/lib/i18n/provider";
import { getI18n } from "@/lib/i18n/server";
import LanguageSwitcher from "@/components/language-switcher";

// Keep request cookies below the root layout so marketing pages stay static.
export default async function LocalizedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { locale } = await getI18n();
  return (
    <I18nProvider locale={locale}>
      <div className="dia-ui pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-end px-5 pt-4" style={{ background: "transparent" }}>
        <LanguageSwitcher compact />
      </div>
      {children}
    </I18nProvider>
  );
}
