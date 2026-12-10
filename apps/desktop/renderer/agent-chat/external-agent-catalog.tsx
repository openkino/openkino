import type { ReactNode } from "react";
import { homeSourceIconPaths } from "../home/home-source-icons";

export interface ExternalAgentCatalogItem {
  readonly id: string;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly group: "cn" | "global";
  readonly badgeZh?: string;
  readonly badgeEn?: string;
}

/**
 * External CLI / MCP Agents that are NOT built into the OpenKino sidecar picker,
 * but connect directly by pasting the OpenKino setup prompt.
 */
export const EXTERNAL_PROMPT_AGENTS: readonly ExternalAgentCatalogItem[] = [
  // China ecosystem — highlighted first
  { id: "doubao-workspace", nameZh: "豆包工作台", nameEn: "Doubao Workspace", group: "cn", badgeZh: "热门", badgeEn: "Popular" },
  { id: "workbuddy", nameZh: "WorkBuddy", nameEn: "WorkBuddy", group: "cn", badgeZh: "热门", badgeEn: "Popular" },
  { id: "trae", nameZh: "Trae", nameEn: "Trae", group: "cn" },
  { id: "kimi-cli", nameZh: "Kimi CLI", nameEn: "Kimi CLI", group: "cn" },
  { id: "deepseek-reasonix", nameZh: "DeepSeek Reasonix", nameEn: "DeepSeek Reasonix", group: "cn" },
  { id: "deepseek-harness", nameZh: "DeepSeek Harness", nameEn: "DeepSeek Harness", group: "cn" },

  // Global ecosystem — coding & desktop MCP/CLI agents
  { id: "claude-desktop", nameZh: "Claude Desktop", nameEn: "Claude Desktop", group: "global" },
  { id: "cursor", nameZh: "Cursor", nameEn: "Cursor", group: "global" },
  { id: "vscode-copilot", nameZh: "VS Code + Copilot", nameEn: "VS Code + Copilot", group: "global" },
  { id: "copilot-cli", nameZh: "GitHub Copilot CLI", nameEn: "GitHub Copilot CLI", group: "global" },
  { id: "opencode", nameZh: "OpenCode", nameEn: "OpenCode", group: "global" },
  { id: "openclaw", nameZh: "OpenClaw", nameEn: "OpenClaw", group: "global" },
  { id: "cline", nameZh: "Cline", nameEn: "Cline", group: "global" },
  { id: "kiro", nameZh: "Kiro", nameEn: "Kiro", group: "global" },
  { id: "raven", nameZh: "Raven", nameEn: "Raven", group: "global" },
  { id: "pi-agent", nameZh: "Pi Agent", nameEn: "Pi Agent", group: "global" },
  { id: "mistral-vibe", nameZh: "Mistral Vibe CLI", nameEn: "Mistral Vibe CLI", group: "global" },
  { id: "hermes", nameZh: "Hermes Agent", nameEn: "Hermes Agent", group: "global" },
] as const;

/** Crisp self-contained vector brand marks — zero network requests, safe inside packaged Electron apps. */
export function ExternalAgentLogo({ id, size = 16 }: { id: string; size?: number }): ReactNode {
  const props = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": true as const };

  switch (id) {
    case "doubao-workspace":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="url(#ok-doubao-g)" />
          <circle cx="9.2" cy="10.2" r="1.5" fill="#fff" />
          <circle cx="14.8" cy="10.2" r="1.5" fill="#fff" />
          <path d="M8.5 14.3c1 1.4 2.2 2 3.5 2s2.5-.6 3.5-2" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />
          <defs>
            <linearGradient id="ok-doubao-g" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop stopColor="#38BDF8" />
              <stop offset="1" stopColor="#2563EB" />
            </linearGradient>
          </defs>
        </svg>
      );
    case "workbuddy":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="url(#ok-wb-g)" />
          <path d="M6.2 8.2L8.7 15.8L12 10.2L15.3 15.8L17.8 8.2" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
          <defs>
            <linearGradient id="ok-wb-g" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FB923C" />
              <stop offset="1" stopColor="#EC4899" />
            </linearGradient>
          </defs>
        </svg>
      );
    case "trae":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#101815" stroke="#32F08C" strokeWidth="1.5" />
          <path d="M7 8h10M12 8v9" stroke="#32F08C" strokeWidth="2.3" strokeLinecap="round" />
          <circle cx="16.2" cy="15.2" r="1.6" fill="#32F08C" />
        </svg>
      );
    case "kimi-cli":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#111827" stroke="#60A5FA" strokeWidth="1.4" />
          <path d="M8.5 7v10M15.8 7l-6.2 5 6.4 5" stroke="#F8FAFC" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="16.5" cy="7.2" r="1.4" fill="#38BDF8" />
        </svg>
      );
    case "deepseek-reasonix":
    case "deepseek-harness":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill={id === "deepseek-harness" ? "#3730A3" : "#1D4ED8"} />
          <path
            d="M6.5 13.8c1.5-3.4 4.6-5.3 8.1-4.8 1.5.2 2.4 1 2.9 1.8-.9-.1-1.9.2-2.6.9 1.4.4 2.1 1.6 1.8 2.8-.6 2.1-3.1 3-6.1 2.5-2.1-.3-3.6-1.5-4.1-3.2Z"
            fill="#E0F2FE"
          />
          <circle cx="13.2" cy="11.8" r="1" fill="#1E3A8A" />
        </svg>
      );
    case "claude-desktop":
      return (
        <svg {...props}>
          <path d={homeSourceIconPaths.claude} fill="#D97757" />
        </svg>
      );
    case "cursor":
      return (
        <svg {...props}>
          <path d="M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4L12 2.5Z" fill="#18181B" stroke="#E4E4E7" strokeWidth="1.5" />
          <path d="M12 2.5L20.5 7.4L12 12.2L3.5 7.4L12 2.5Z" fill="#FFFFFF" fillOpacity="0.9" />
          <path d="M12 12.2V21.5L20.5 16.6V7.4L12 12.2Z" fill="#A1A1AA" fillOpacity="0.65" />
        </svg>
      );
    case "vscode-copilot":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#0F2942" stroke="#38BDF8" strokeWidth="1.4" />
          <path d="M16.5 6.8v10.4L12.8 15V9l3.7-2.2ZM7.5 14.4l5.3-5.4M7.5 9.6l5.3 5.4" stroke="#38BDF8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "copilot-cli":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#1E293B" stroke="#94A3B8" strokeWidth="1.4" />
          <path d="M7.5 9.5l3 2.5-3 2.5M12.5 15h4" stroke="#E2E8F0" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "opencode":
      return (
        <svg {...props}>
          <rect x="2.5" y="2.5" width="19" height="19" rx="4.5" fill="#18181B" stroke="#F4F4F5" strokeWidth="1.6" />
          <rect x="7.5" y="7.5" width="9" height="9" rx="1.5" fill="#F4F4F5" />
          <rect x="10.2" y="10.2" width="3.6" height="3.6" fill="#18181B" />
        </svg>
      );
    case "openclaw":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#3B1219" stroke="#F87171" strokeWidth="1.4" />
          <path d="M8.5 16.5c-2-1.8-2.6-4.7-1.2-7.3.7 1.3 1.7 2 3 2.1-.6-1.9-.2-3.9 1.2-5.3 1.2 1.8 1.5 3.6 1 5.3 1.4-.2 2.4-.9 3.2-2.1 1.3 2.6.7 5.5-1.3 7.3" stroke="#FB7185" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "cline":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#0F172A" stroke="#22D3EE" strokeWidth="1.4" />
          <rect x="6.5" y="8" width="11" height="8" rx="3" stroke="#22D3EE" strokeWidth="1.6" />
          <circle cx="10" cy="12" r="1.2" fill="#22D3EE" />
          <circle cx="14" cy="12" r="1.2" fill="#22D3EE" />
        </svg>
      );
    case "kiro":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#2E1065" stroke="#A78BFA" strokeWidth="1.4" />
          <path d="M8 16.5V11a4 4 0 0 1 8 0v5.5l-2-1.4-2 1.4-2-1.4-2 1.4Z" fill="#DDD6FE" />
          <circle cx="10.6" cy="11.2" r="1" fill="#2E1065" />
          <circle cx="13.6" cy="11.2" r="1" fill="#2E1065" />
        </svg>
      );
    case "raven":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#1E1B4B" stroke="#818CF8" strokeWidth="1.4" />
          <path d="M6.5 14.5c2.2-4.2 5.8-6.4 11-6.5-2.1 1.8-3.6 4.1-4.3 6.8-2.2-.8-4.5-.9-6.7-.3Z" fill="#C7D2FE" />
        </svg>
      );
    case "pi-agent":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#291F0E" stroke="#FBBF24" strokeWidth="1.4" />
          <path d="M7 9h10M9.8 9v7.2M14.4 9v5.4c0 1 .6 1.6 1.5 1.6" stroke="#FDE68A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "mistral-vibe":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="5.5" fill="#1C1917" />
          <rect x="5.5" y="6.5" width="3" height="3" fill="#FACC15" />
          <rect x="15.5" y="6.5" width="3" height="3" fill="#FACC15" />
          <rect x="5.5" y="9.5" width="5.5" height="3" fill="#FB923C" />
          <rect x="13" y="9.5" width="5.5" height="3" fill="#FB923C" />
          <rect x="5.5" y="12.5" width="13" height="3" fill="#F97316" />
          <rect x="5.5" y="15.5" width="3.5" height="2.5" fill="#EF4444" />
          <rect x="10.2" y="15.5" width="3.5" height="2.5" fill="#EF4444" />
          <rect x="15" y="15.5" width="3.5" height="2.5" fill="#EF4444" />
        </svg>
      );
    case "hermes":
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#172554" stroke="#60A5FA" strokeWidth="1.4" />
          <path d="M6.5 14.5l4-6.5h7l-3.2 3.2h2.2l-5.5 5.3 1.2-3.4H6.5Z" fill="#93C5FD" />
        </svg>
      );
    default:
      return (
        <svg {...props}>
          <rect x="2" y="2" width="20" height="20" rx="6" fill="#27272A" stroke="#71717A" strokeWidth="1.4" />
          <path d="M8 9.5l2.5 2.5L8 14.5M12.5 14.5H16" stroke="#E4E4E7" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
}
