import { getI18n } from "@/lib/i18n/server";
import Link from "next/link";

export async function generateMetadata() {
  const { t } = await getI18n();
  return {
    title: t("Check your email - OpenReply"),
    description: t("A sign-in link was sent to your email."),
  };
}

export default async function VerifyRequestPage() {
  const { t } = await getI18n();
  return (
    <div className="dia-ui ui-wallpaper min-h-dvh flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-[420px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="ui-brand mb-5" aria-hidden="true">OR</span>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            OpenReply
          </h1>
        </div>

        <div className="ui-glass rounded-2xl p-8 text-center">
          <h2 className="text-lg font-semibold mb-2">{t("Check your email")}</h2>
          <p className="text-sm text-muted">
            {t("We sent you a secure sign-in link. Open it on this device to continue.")}
          </p>
          <p className="mt-6 text-sm">
            <Link href="/login" className="ui-button w-full">
              {t("Back to sign in")}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
