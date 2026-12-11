import { useEffect, useState } from "react";
import { Bug, ExternalLink, Globe, Info, Lock, Scale, Shield } from "lucide-react";
import { SettingsRow } from "../canvas/SettingsRow";
import { BuildInfo } from "../shell/BuildInfo";
import { COMMUNITY_URLS, DiscordIcon, GitHubIcon, WeChatGroupDialog, WeChatIcon } from "../shell/community-links";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

const POLICY_LINKS = [
  { id: "website", url: COMMUNITY_URLS.website, en: "Website", zh: "官方网站", icon: Globe },
  { id: "discord", url: COMMUNITY_URLS.discord, en: "Discord", zh: "Discord", icon: DiscordIcon },
  { id: "github", url: COMMUNITY_URLS.github, en: "GitHub", zh: "GitHub", icon: GitHubIcon },
  { id: "privacy", url: COMMUNITY_URLS.privacy, en: "Privacy Policy", zh: "隐私政策", icon: Lock },
  { id: "security", url: COMMUNITY_URLS.security, en: "Security", zh: "安全政策", icon: Shield },
  { id: "issues", url: COMMUNITY_URLS.issues, en: "Report an issue", zh: "反馈问题", icon: Bug },
] as const;

export function AboutOpenKino() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const en = locale === "en";
  const [version, setVersion] = useState<string>();
  const [error, setError] = useState<string>();
  const [wechatOpen, setWechatOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void window.studio.getRuntimeInfo().then(
      (info) => {
        if (active) setVersion(info.appVersion);
      },
      () => {
        // BuildInfo below already surfaces runtime info errors.
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const openLink = (url: string) => {
    setError(undefined);
    void window.studio.openAgentLink(url).catch((cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    });
  };

  return (
    <div className="settings-about">
      <section className="settings-card" aria-label={en ? "About OpenKino" : "关于 OpenKino"}>
        <SettingsRow
          icon={Info}
          name={version ? `OpenKino ${version}` : "OpenKino"}
          hint={
            en
              ? "Open-source AI film studio & local-first desktop video editor."
              : "开源 AI 电影工作室与本地优先桌面视频剪辑软件。"
          }
        >
          <button
            type="button"
            className="settings-card-action"
            onClick={() => openLink(COMMUNITY_URLS.releases)}
          >
            <span>{en ? "Check releases" : "检查更新"}</span>
            <ExternalLink size={13} aria-hidden="true" />
          </button>
        </SettingsRow>

        <SettingsRow
          icon={Scale}
          name={en ? "Open-source license" : "开源许可证"}
          hint={
            en
              ? "Apache-2.0 License · Third-party notices"
              : "Apache-2.0 许可证 · 第三方开源声明"
          }
        >
          <button
            type="button"
            className="settings-card-action"
            onClick={() => openLink(COMMUNITY_URLS.license)}
          >
            <span>{en ? "View license" : "查看许可证"}</span>
            <ExternalLink size={13} aria-hidden="true" />
          </button>
        </SettingsRow>

        <div className="settings-about-links">
          <span className="settings-about-links-label">
            {en ? "Links & policies" : "链接与政策"}
          </span>
          <div className="settings-about-pills">
            {POLICY_LINKS.map((link) => {
              const Icon = link.icon;
              return (
                <button
                  key={link.id}
                  type="button"
                  className="settings-about-pill"
                  onClick={() => openLink(link.url)}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{en ? link.en : link.zh}</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </button>
              );
            })}
            <button
              type="button"
              className="settings-about-pill"
              onClick={() => setWechatOpen(true)}
            >
              <WeChatIcon size={13} aria-hidden="true" />
              <span>{en ? "WeChat / WeCom" : "企业微信群"}</span>
            </button>
          </div>
        </div>

        {error && (
          <p className="settings-row-error" role="alert">
            {error}
          </p>
        )}
      </section>

      <BuildInfo />
      <WeChatGroupDialog open={wechatOpen} english={en} onClose={() => setWechatOpen(false)} />
    </div>
  );
}
