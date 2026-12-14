"use client";

import Link from "next/link";
import { Dismiss, Shell, Title, primaryBtn } from "./Banner";
import { useStore } from "./store";
import { trackClient } from "./track";

/**
 * The Auto-apply page's way into the interview (#1449): the answers back up what drafts say. It uses the Finds search
 * banner so it never reads as one more application in the queue (#1948). Shows while the interview has a question;
 * once closed, it stays closed for that person.
 */
export function InterviewBanner() {
  const { state, readOnly, putSettings } = useStore();
  if (!state.user.interview || !state.user.interviewOpen || state.settings.interviewBannerClosed || readOnly) return null;
  return (
    <Shell label="Interview">
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          <Title>A few quick questions make your drafts stronger</Title>
          <Link
            href="/interview"
            onClick={() => trackClient("tip_clicked", "interview-banner")}
            style={{ ...primaryBtn, alignSelf: "flex-start", display: "inline-flex", alignItems: "center", textDecoration: "none" }}
          >
            Start
          </Link>
        </div>
        <Dismiss onClick={() => putSettings({ interviewBannerClosed: true })} label="Close" />
      </div>
    </Shell>
  );
}
