"use client";

import { Bot, Check, Lock, MessageSquare, Radio, Workflow, Zap } from "lucide-react";
import { useTranslations } from "next-intl";

import type { Feature } from "@/lib/account-features";

/** Urpio's own WhatsApp number: where customers ask to add an add-on. */
const URPIO_WHATSAPP = "919217488332";

const WHATSAPP_PERKS = [
  { icon: MessageSquare, key: "perkInbox" },
  { icon: Radio, key: "perkBroadcasts" },
  { icon: Zap, key: "perkAutomations" },
  { icon: Workflow, key: "perkFlows" },
  { icon: Bot, key: "perkAgents" },
] as const;

/** Shown in place of a section whose add-on the account doesn't have yet. */
export function AddonLocked({ feature, accountName }: { feature: Feature; accountName?: string }) {
  const t = useTranslations("AddonLocked");
  const name = feature === "whatsapp" ? "WhatsApp" : "IMart";
  const ask = t("askText", { addon: name, account: accountName ?? "" });

  return (
    <div className="mx-auto mt-10 max-w-lg rounded-xl border border-border bg-muted/40 p-6 sm:p-8">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-500/15">
          <Lock className="h-5 w-5 text-amber-400" />
        </span>
        <div>
          <h2 className="text-lg font-semibold text-foreground">{t("title", { addon: name })}</h2>
          <p className="text-sm text-muted-foreground">{t("price")}</p>
        </div>
      </div>

      {feature === "whatsapp" && (
        <ul className="mt-5 space-y-3">
          {WHATSAPP_PERKS.map(({ icon: Icon, key }) => (
            <li key={key} className="flex items-start gap-3 text-sm text-foreground">
              <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              {t(key)}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-5 flex items-start gap-2 text-xs text-muted-foreground">
        <Check className="mt-px h-3.5 w-3.5 shrink-0" />
        {t("keepData")}
      </p>

      <a
        href={`https://wa.me/${URPIO_WHATSAPP}?text=${encodeURIComponent(ask)}`}
        target="_blank"
        rel="noreferrer"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        {t("cta", { addon: name })}
      </a>
    </div>
  );
}
