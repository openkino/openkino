import { useDesktopCopy } from "../shared-ui/desktop-language";
import { useEffect, useState } from "react";
import { homeOnboardingKey } from "./home-onboarding";

export function HomeOnboarding({
  modelName,
  busy,
  onModelSetup,
  onCompose,
}: {
  sources?: string[];
  modelName?: string;
  busy: boolean;
  onModelSetup: () => void;
  onCompose: () => void;
}) {
  const copy = useDesktopCopy();
  const [step, setStep] = useState(() => {
    try {
      const value = localStorage.getItem(homeOnboardingKey);
      return value === "done"
        ? 0
        : value === "seen"
          ? Number(sessionStorage.getItem(homeOnboardingKey) ?? 0)
          : 1;
    } catch {
      return 1;
    }
  });
  useEffect(() => {
    if (step) {
      try {
        localStorage.setItem(homeOnboardingKey, "seen");
        sessionStorage.setItem(homeOnboardingKey, String(step));
      } catch {
        /* Keep live guide. */
      }
    }
  }, [step]);
  const advance = (next: number) => {
    try {
      if (next) sessionStorage.setItem(homeOnboardingKey, String(next));
      else {
        localStorage.setItem(homeOnboardingKey, "done");
        sessionStorage.removeItem(homeOnboardingKey);
      }
    } catch {
      /* Keep live guide. */
    }
    setStep(next);
  };
  if (!step) return null;
  return (
    <section className="home-onboarding" aria-label={copy.onboarding}>
      <div className="home-section-heading">
        <h2>{copy.onboardingStep(Math.min(step, 2))}</h2>
        <button disabled={busy} onClick={() => advance(0)}>
          {copy.skipOnboarding}
        </button>
      </div>
      {step === 1 ? (
        <>
          <strong>{copy.pickAvailableModel}</strong>
          <p>
            {modelName
              ? copy.currentModel(modelName)
              : copy.connectModelHint}
          </p>
          <div className="home-inline-actions">
            <button disabled={busy} onClick={onModelSetup}>
              {copy.signInOrChooseModel}
            </button>
            <button disabled={busy} onClick={() => advance(2)}>
              {copy.next}
            </button>
          </div>
        </>
      ) : (
        <>
          <strong>{copy.startWithIdea}</strong>
          <p>
            {copy.startWithIdeaHint}
          </p>
          <div className="home-inline-actions">
            <button disabled={busy} onClick={() => advance(1)}>
              {copy.back}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                advance(0);
                onCompose();
              }}
            >
              {copy.startCreating}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
