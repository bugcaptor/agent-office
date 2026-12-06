// src/renderer/layout/UIChrome.tsx
//
// Layer 1 of the app's z-stack: TopBar + notification
// ticker + BottomBar, positioned over the office canvas. This root container
// is `pointer-events: none` (see `layout.css`) so empty space passes clicks
// straight through to the office canvas underneath (Layer 0) — only the
// bars themselves and the ticker cards opt back in to `pointer-events: auto`.
import { WorkItemsPanel } from "../workpanels/WorkItemsPanel";
import { SessionHistoryPanel } from "../workpanels/SessionHistoryPanel";
import { NotificationTicker } from "../notification/NotificationTicker";
import { CharacterProposalTicker } from "../characterProposal/CharacterProposalTicker";
import { WorktreeReviewTicker } from "../repoRegistry/WorktreeReview";
import { WorktreeLeftoverTicker } from "../repoRegistry/WorktreeLeftover";
import { BottomBar } from "./BottomBar";
import { ProfileLoadBanner } from "./ProfileLoadBanner";
import { TopBar } from "./TopBar";
import { WebDashIndicator } from "../webdash/WebDashIndicator";
import { StartDialog } from "../workpanels/StartDialog";
import { RepoStartPalette } from "../repoRegistry/RepoStartPalette";

export function UIChrome() {
  return (
    <div className="ui-chrome">
      <TopBar />
      <ProfileLoadBanner />
      <WorkItemsPanel />
      <SessionHistoryPanel />
      <div className="ticker-column">
        <CharacterProposalTicker />
        <WorktreeReviewTicker />
        <WorktreeLeftoverTicker />
        <NotificationTicker />
      </div>
      <WebDashIndicator />
      <BottomBar />
      <StartDialog />
      <RepoStartPalette />
    </div>
  );
}
