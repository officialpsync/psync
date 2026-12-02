import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Home, Compass } from "lucide-react";

export const metadata: Metadata = {
  title: "404 · Page not found — Psync",
  description: "The page you are looking for does not exist on Psync.",
};

export default function NotFound() {
  return (
    <main className="ps-404">
      <style>{NOT_FOUND_CSS}</style>

      <div className="ps-404-card">
        <div className="ps-404-brand">
          <div className="ps-404-logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/favicon.ico" alt="Psync" width={40} height={40} />
          </div>
          <span className="ps-404-badge">
            <Compass size={13} strokeWidth={2.2} aria-hidden />
            Error 404
          </span>
        </div>

        <div className="ps-404-code ps-num" aria-hidden>
          404
        </div>

        <h1 className="ps-404-title">Page not found</h1>
        <p className="ps-404-sub">
          The page you&apos;re looking for doesn&apos;t exist, was moved, or the link may be out of date.
        </p>

        <div className="ps-404-actions">
          <Link href="/dashboard" className="ps-btn ps-btn--primary ps-btn--lg">
            <span>Go to dashboard</span>
            <ArrowRight size={16} aria-hidden />
          </Link>
          <Link href="/" className="ps-btn ps-btn--secondary ps-btn--lg">
            <Home size={16} aria-hidden />
            <span>Back home</span>
          </Link>
        </div>

        <p className="ps-404-foot">
          Psync &middot;{" "}
          <Link href="/portal" className="ps-404-link">
            Member portal
          </Link>{" "}
          &middot;{" "}
          <Link href="/login" className="ps-404-link">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}

const NOT_FOUND_CSS = `
.ps-404 {
  flex: 1;
  width: 100%;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: calc(24px + var(--safe-top)) 20px calc(24px + var(--safe-bottom));
  background:
    radial-gradient(1000px 520px at 50% -10%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 64%),
    var(--bg);
}

.ps-404-card {
  width: 100%;
  max-width: 440px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 26px;
  box-shadow: var(--shadow-md);
  padding: 40px 36px 32px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.ps-404-brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.ps-404-logo {
  width: 60px;
  height: 60px;
  border-radius: 18px;
  background: var(--fill);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
  display: grid;
  place-items: center;
}

.ps-404-logo img {
  display: block;
  width: 40px;
  height: 40px;
  border-radius: 10px;
}

.ps-404-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 11px;
  border-radius: var(--radius-pill);
  background: var(--accent-dim);
  border: 1px solid var(--accent-border);
  color: var(--accent);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.ps-404-code {
  margin-top: 14px;
  font-size: 72px;
  font-weight: 800;
  line-height: 1;
  letter-spacing: -0.05em;
  background: linear-gradient(180deg, var(--text-primary) 15%, var(--text-tertiary) 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  user-select: none;
}

.ps-404-title {
  margin-top: 10px;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.03em;
  color: var(--text-primary);
}

.ps-404-sub {
  margin-top: 8px;
  font-size: 14.5px;
  line-height: 1.55;
  color: var(--text-secondary);
  max-width: 340px;
}

.ps-404-actions {
  margin-top: 28px;
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  justify-content: center;
}

.ps-404-actions .ps-btn {
  flex: 1 1 160px;
}

.ps-404-foot {
  margin-top: 26px;
  font-size: 12.5px;
  color: var(--text-tertiary);
}

.ps-404-link {
  color: var(--text-secondary);
  text-decoration: none;
  font-weight: 500;
  transition: color 140ms ease;
}

.ps-404-link:hover {
  color: var(--accent);
}

@media (max-width: 480px) {
  .ps-404 {
    padding: calc(32px + var(--safe-top)) 16px calc(24px + var(--safe-bottom));
  }
  .ps-404-card {
    padding: 32px 22px 26px;
    border-radius: 22px;
  }
  .ps-404-code {
    font-size: 58px;
  }
  .ps-404-title {
    font-size: 21px;
  }
}
`;
