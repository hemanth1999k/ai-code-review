'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { CLAUDE_MODELS, CLAUDE_PRICES, errorText, mediumReviewUsd, money, postJson, priceKey, randomHex, randomPassword } from '@/lib/client';
import type { SetupStatus } from '@/lib/setup/status';
import type { HostCheck, ModelCheck } from '@/lib/setup/checks';
import { cn } from '@/lib/utils';

import { RepoSwitches } from '../RepoSwitches';
import { ReviewForm } from '../ReviewForm';
import { Button, Check, Chip, Dot, Field, Input, Kbd, Notice, Seg, Select, Spinner, Switch, Textarea } from '../ui';

/**
 * The guided setup. Seven short steps, each of which saves what it collects
 * and checks it live before moving on. The server's status is the only source
 * of truth for what is done: it is re-read after every save, so the rail on
 * the left always shows the real state and any step can be revisited.
 */
type StepId = 'welcome' | 'account' | 'hosts' | 'models' | 'limits' | 'trigger' | 'review' | 'done';
const STEPS: { id: StepId; title: string; short: string }[] = [
  { id: 'welcome', title: 'Welcome', short: 'Start' },
  { id: 'account', title: 'Your account', short: 'Account' },
  { id: 'hosts', title: 'Code host and repositories', short: 'Repositories' },
  { id: 'models', title: 'Models', short: 'Models' },
  { id: 'limits', title: 'Cost and strictness', short: 'Limits' },
  { id: 'trigger', title: 'Comment trigger', short: 'Trigger' },
  { id: 'review', title: 'First review', short: 'First review' },
  { id: 'done', title: 'All set', short: 'Done' },
];

interface Props {
  initial: SetupStatus;
  firstRun: boolean;
  suggestedOrigin: string | null;
  onLocalhost: boolean;
  /** A step named in the address, such as ?step=hosts after the first sign-in. */
  initialStep?: string;
}

type SaveFn = (values: Record<string, string>, name?: string) => Promise<SetupStatus>;

const val = (s: SetupStatus, key: string) => s.settings.find((x) => x.key === key);

export function SetupWizard({ initial, firstRun, suggestedOrigin, onLocalhost, initialStep }: Props) {
  const [status, setStatus] = useState(initial);
  const [step, setStep] = useState<StepId>(() => {
    if (initialStep && STEPS.some((s) => s.id === initialStep)) return initialStep as StepId;
    if (firstRun) return 'welcome';
    if (!initial.steps.hosts || !initial.steps.repos) return 'hosts';
    if (!initial.steps.models) return 'models';
    return 'welcome';
  });
  const [persistWarning, setPersistWarning] = useState<string | null>(null);

  const save: SaveFn = useCallback(async (values, name) => {
    const d = await postJson<{ persisted: boolean; reason: string | null; status: SetupStatus }>('/api/setup', { values, name });
    setStatus(d.status);
    setPersistWarning(d.persisted ? null : `Saved for this running server only: the settings file could not be written (${d.reason ?? 'read-only disk'}). Copy the values into your host's environment settings so they survive a restart.`);
    return d.status;
  }, []);

  const idx = STEPS.findIndex((s) => s.id === step);
  const go = (id: StepId) => {
    setStep(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const next = () => go(STEPS[Math.min(idx + 1, STEPS.length - 1)].id);
  const done: Record<StepId, boolean> = {
    welcome: true,
    account: status.steps.account,
    hosts: status.steps.hosts && status.steps.repos,
    models: status.steps.models,
    limits: status.steps.models,
    trigger: status.webhookReady,
    review: status.complete,
    done: status.complete,
  };
  // Steps after the account are reachable only once sign-in exists, because every save after that needs an admin session.
  const reachable = (id: StepId) => id === 'welcome' || id === 'account' || status.steps.account;

  return (
    <div className="grid grid-cols-[220px_minmax(0,1fr)] gap-10 max-md:grid-cols-1 max-md:gap-6 pt-10 pb-16">
      <aside className="md:sticky md:top-20 md:self-start">
        <ol className="grid gap-1 max-md:flex max-md:overflow-x-auto max-md:gap-2 max-md:pb-1">
          {STEPS.map((s, i) => {
            const active = s.id === step;
            const ok = done[s.id] && i !== 0 && i !== STEPS.length - 1;
            return (
              <li key={s.id} className="max-md:shrink-0">
                <button
                  type="button"
                  disabled={!reachable(s.id)}
                  onClick={() => go(s.id)}
                  className={cn(
                    'w-full flex items-center gap-3 px-3 h-10 rounded-[9px] text-sm text-left cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
                    active ? 'bg-surface border border-line text-ink shadow-[0_1px_2px_rgba(0,0,0,.04)]' : 'text-ink-2 hover:text-ink',
                  )}>
                  <span className={cn('w-[22px] h-[22px] rounded-full grid place-items-center font-mono text-[11px] border shrink-0', ok ? 'bg-ink text-bg border-ink' : active ? 'border-ink text-ink' : 'border-line-strong text-ink-3')}>
                    {ok ? <Check /> : i}
                  </span>
                  <span className="max-md:hidden">{s.title}</span>
                  <span className="md:hidden">{s.short}</span>
                </button>
              </li>
            );
          })}
        </ol>
        <p className="mt-5 text-xs text-ink-3 leading-relaxed max-md:hidden">
          {status.storeWritable ? (
            <>
              Settings are saved to <code className="text-ink-2">.data/settings.json</code> on the server and apply at once.
            </>
          ) : (
            'This host has no writable disk. Settings apply to the running server; copy them into the host’s environment to keep them.'
          )}
        </p>
      </aside>

      <div className="min-w-0 grid gap-5">
        {persistWarning && <Notice tone="warn">{persistWarning}</Notice>}
        {step === 'welcome' && <Welcome firstRun={firstRun} status={status} onNext={next} />}
        {step === 'account' && <Account firstRun={firstRun} status={status} save={save} onNext={next} />}
        {step === 'hosts' && <Hosts status={status} save={save} onNext={next} />}
        {step === 'models' && <Models status={status} save={save} onNext={next} />}
        {step === 'limits' && <Limits status={status} save={save} onNext={next} />}
        {step === 'trigger' && <Trigger status={status} save={save} onNext={next} suggestedOrigin={suggestedOrigin} onLocalhost={onLocalhost} />}
        {step === 'review' && <FirstReview status={status} onNext={next} />}
        {step === 'done' && <Done status={status} />}
      </div>
    </div>
  );
}

/* ---------------- shared bits ---------------- */

function StepHead({ n, title, lede }: { n: number; title: string; lede: React.ReactNode }) {
  return (
    <div className="max-w-[640px]">
      <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">Step {n} of 6</span>
      <h1 className="mt-3 text-[clamp(30px,4vw,40px)] leading-[1.06] tracking-[-0.035em] text-ink">{title}</h1>
      <p className="mt-3 text-[15px] text-ink-2 leading-relaxed">{lede}</p>
    </div>
  );
}

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn('bg-surface border border-line rounded-[14px] p-6 grid gap-5', className)}>{children}</div>;
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

function SecretInput({ id, value, onChange, placeholder, saved }: { id: string; value: string; onChange: (v: string) => void; placeholder: string; saved?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex gap-2">
      <Input id={id} mono type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} placeholder={saved ? `saved ${saved} · paste to replace` : placeholder} />
      <Button type="button" variant="ghost" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide' : 'Show'}>
        {show ? 'Hide' : 'Show'}
      </Button>
    </div>
  );
}

function Result({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  if (ok === null) return null;
  return (
    <div className={cn('flex items-start gap-2 text-[13px] leading-relaxed', ok ? 'text-good' : 'text-critical')}>
      <Dot tone={ok ? 'good' : 'bad'} />
      <span className="-mt-[3px] text-ink-2">{children}</span>
    </div>
  );
}

/* ---------------- 0. welcome ---------------- */

function Welcome({ firstRun, status, onNext }: { firstRun: boolean; status: SetupStatus; onNext: () => void }) {
  const items = [
    ['Your account', 'An admin password for this page, and an optional reviewer password for the team.'],
    ['Code host and repositories', 'A GitHub or Bitbucket token, checked live against the repositories you list.'],
    ['Models', 'Claude, ChatGPT, Gemini or any OpenAI-compatible endpoint, one or several. Each key is checked before it is saved.'],
    ['Cost and strictness', 'The cap per review, the lowest severity worth posting, the review team and verifier, and optional history and background jobs.'],
    ['Comment trigger', 'The word people type on a pull request, and the webhook that makes it work once deployed.'],
    ['First review', 'Paste a pull request link and preview a real review without posting anything.'],
  ];
  return (
    <div className="grid gap-6 rise">
      <div className="max-w-[640px]">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">{firstRun ? 'First run' : 'Settings'}</span>
        <h1 className="mt-3 text-[clamp(34px,5vw,52px)] leading-[1.04] tracking-[-0.04em] text-ink">{firstRun ? 'Let’s get your reviewer running.' : 'Everything the reviewer needs, in one place.'}</h1>
        <p className="mt-4 text-[17px] text-ink-2 leading-relaxed">
          {firstRun
            ? 'Six short steps, about five minutes. Every token and key is checked live before it is saved, and the last step is a real review you can preview without posting.'
            : 'Walk the steps again to change anything. Each one re-checks what it saves. Nothing is written until you press Save.'}
        </p>
      </div>
      {firstRun && !status.steps.account && (
        <Notice tone="warn">
          <b className="text-ink font-medium">Until an admin password is set, anyone who can open this page can run setup.</b> Step one closes that window, so do it first.
        </Notice>
      )}
      <Panel className="p-0 divide-y divide-line gap-0">
        {items.map(([t, d], i) => (
          <div key={t} className="grid grid-cols-[32px_1fr] gap-4 px-6 py-4">
            <span className="w-[22px] h-[22px] rounded-full border border-line-strong grid place-items-center font-mono text-[11px] text-ink-2 mt-0.5">{i + 1}</span>
            <div>
              <p className="text-sm font-medium text-ink">{t}</p>
              <p className="text-[13.5px] text-ink-2 mt-0.5">{d}</p>
            </div>
          </div>
        ))}
      </Panel>
      <Actions>
        <Button size="lg" onClick={onNext}>
          {firstRun ? 'Start' : 'Walk through the steps'}
        </Button>
        {!firstRun && (
          <a href="/" className="text-sm text-ink-2 underline underline-offset-4 hover:text-ink">
            Back to reviews
          </a>
        )}
      </Actions>
    </div>
  );
}

/* ---------------- 1. account ---------------- */

function Account({ firstRun, status, save, onNext }: { firstRun: boolean; status: SetupStatus; save: SaveFn; onNext: () => void }) {
  const [name, setName] = useState('');
  const [admin, setAdmin] = useState('');
  const [reviewer, setReviewer] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasAdmin = status.steps.account;
  const hasReviewer = !!val(status, 'REVIEWER_PASSWORD')?.set;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const values: Record<string, string> = {};
      if (admin) values.ADMIN_PASSWORD = admin;
      if (reviewer) values.REVIEWER_PASSWORD = reviewer;
      if (Object.keys(values).length === 0 && hasAdmin) return onNext();
      if (!values.ADMIN_PASSWORD && !hasAdmin) throw new Error('Choose an admin password first.');
      await save(values, name);
      if (firstRun) {
        // The server set a session cookie; a full reload lets the header show it.
        window.location.assign('/setup?step=hosts');
        return;
      }
      onNext();
    } catch (err) {
      setError(errorText(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-6 rise">
      <StepHead n={1} title="Your account" lede={hasAdmin ? 'Sign-in is set up. Leave a password blank to keep it as it is.' : 'The admin can run reviews and switch repositories on and off. Reviewers can only run reviews. Sign-in is two shared passwords and a 12-hour cookie; put the app behind your own single sign-on for a larger team.'} />
      <Panel>
        {firstRun && (
          <Field label="Your name" htmlFor="name" hint="Shown as “Requested by” on reviews you ask for.">
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} placeholder="Priya K." />
          </Field>
        )}
        <Field label={hasAdmin ? 'New admin password' : 'Admin password'} htmlFor="adminPw" hint="At least 8 characters. Generate one and keep it in your password manager.">
          <div className="flex gap-2">
            <Input id="adminPw" mono autoComplete="new-password" value={admin} onChange={(e) => setAdmin(e.target.value)} placeholder={hasAdmin ? 'leave blank to keep' : 'choose one, or Generate'} />
            <Button type="button" variant="ghost" onClick={() => setAdmin(randomPassword())}>
              Generate
            </Button>
          </div>
        </Field>
        <Field label={<>Reviewer password <span className="text-ink-3 font-normal">optional</span></>} htmlFor="reviewerPw" hint={hasReviewer ? 'A reviewer password is set. Leave blank to keep it.' : 'For people who may run reviews but not change settings.'}>
          <div className="flex gap-2">
            <Input id="reviewerPw" mono autoComplete="new-password" value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder={hasReviewer ? 'leave blank to keep' : 'leave empty to skip'} />
            <Button type="button" variant="ghost" onClick={() => setReviewer(randomPassword())}>
              Generate
            </Button>
          </div>
        </Field>
        {error && <Notice tone="bad">{error}</Notice>}
      </Panel>
      <Actions>
        <Button type="submit" size="lg" disabled={busy || (!admin && !hasAdmin)}>
          {busy && <Spinner />}
          {busy ? 'Saving…' : hasAdmin && !admin && !reviewer ? 'Continue' : 'Save and continue'}
        </Button>
        {firstRun && <span className="text-xs text-ink-3">Saving signs you in as admin.</span>}
      </Actions>
    </form>
  );
}

/* ---------------- 2. hosts + repositories ---------------- */

const parseList = (text: string) =>
  text
    .split(/[\n,]/)
    .map((x) => x.trim().replace(/^https?:\/\/(github\.com|bitbucket\.org)\//, '').replace(/\.git$/, ''))
    .filter(Boolean);

function Hosts({ status, save, onNext }: { status: SetupStatus; save: SaveFn; onNext: () => void }) {
  const [gh, setGh] = useState(status.hosts.github || !status.hosts.bitbucket);
  const [bb, setBb] = useState(status.hosts.bitbucket);
  const [ghToken, setGhToken] = useState('');
  const [bbToken, setBbToken] = useState('');
  const [ghRepos, setGhRepos] = useState(status.repos.filter((r) => r.host === 'github').map((r) => `${r.owner}/${r.repo}`).join('\n'));
  const [bbRepos, setBbRepos] = useState(status.repos.filter((r) => r.host === 'bitbucket').map((r) => `${r.owner}/${r.repo}`).join('\n'));
  const [ghCheck, setGhCheck] = useState<HostCheck | null>(null);
  const [bbCheck, setBbCheck] = useState<HostCheck | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ghSaved = val(status, 'GITHUB_TOKEN');
  const bbSaved = val(status, 'BITBUCKET_TOKEN');
  const repoList = () => [...(gh ? parseList(ghRepos).map((r) => `github:${r}`) : []), ...(bb ? parseList(bbRepos).map((r) => `bitbucket:${r}`) : [])].join(',');

  const check = async (kind: 'github' | 'bitbucket') => {
    setChecking(kind);
    setError(null);
    try {
      const d = await postJson<HostCheck>('/api/setup/check', { kind, secret: kind === 'github' ? ghToken : bbToken, repos: repoList() });
      (kind === 'github' ? setGhCheck : setBbCheck)(d);
    } catch (err) {
      setError(errorText(err, 'The check failed.'));
    } finally {
      setChecking(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const values: Record<string, string> = { REVIEW_REPOS: repoList() };
      if (gh && ghToken) values.GITHUB_TOKEN = ghToken;
      if (!gh && ghSaved?.set) values.GITHUB_TOKEN = '';
      if (bb && bbToken) values.BITBUCKET_TOKEN = bbToken;
      if (!bb && bbSaved?.set) values.BITBUCKET_TOKEN = '';
      if (gh && !ghToken && !ghSaved?.set) throw new Error('Paste a GitHub token, or switch GitHub off.');
      if (bb && !bbToken && !bbSaved?.set) throw new Error('Paste a Bitbucket token, or switch Bitbucket off.');
      if (!values.REVIEW_REPOS) throw new Error('List at least one repository.');
      await save(values);
      onNext();
    } catch (err) {
      setError(errorText(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const RepoResults = ({ c }: { c: HostCheck | null }) =>
    c ? (
      <div className="grid gap-2">
        <Result ok={c.ok}>{c.message}</Result>
        {c.repos.length > 0 && (
          <ul className="border border-line rounded-lg divide-y divide-line bg-bg">
            {c.repos.map((r) => (
              <li key={`${r.owner}/${r.repo}`} className="flex items-start gap-3 px-3 py-2 text-[13px]">
                <Dot tone={!r.ok ? 'bad' : r.canHook === false || r.canWrite === false ? 'warn' : 'good'} />
                <span className="-mt-[3px] min-w-0">
                  <span className="font-mono text-ink">{r.name}</span> <span className="text-ink-2">· {r.message}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : null;

  return (
    <form onSubmit={submit} className="grid gap-6 rise">
      <StepHead n={2} title="Code host and repositories" lede="Pick where your pull requests live, paste a token, and list the repositories the reviewer may touch. Only these can ever be read or written. The token is checked against each one before anything is saved." />
      <Panel>
        <div className="flex flex-wrap gap-2">
          <Chip on={gh} onClick={() => setGh((v) => !v || !bb)}>
            GitHub
          </Chip>
          <Chip on={bb} onClick={() => setBb((v) => !v || !gh)}>
            Bitbucket Cloud
          </Chip>
        </div>

        {gh && (
          <div className="grid gap-4 pt-2 border-t border-line">
            <p className="text-sm font-medium text-ink">GitHub</p>
            <Field label="Fine-grained personal access token" htmlFor="ghToken" hint="On a dedicated bot account, granted only the repositories below. Permissions: Metadata Read · Contents Read · Pull requests Read and write · Issues Read and write · Webhooks Read and write.">
              <SecretInput id="ghToken" value={ghToken} onChange={setGhToken} placeholder="github_pat_…" saved={ghSaved?.set ? ghSaved.value : undefined} />
            </Field>
            <Field label="Repositories" htmlFor="ghRepos" hint="owner/repo, one per line or comma separated.">
              <Textarea id="ghRepos" mono rows={3} value={ghRepos} onChange={(e) => setGhRepos(e.target.value)} placeholder={'acme/web\nacme/api'} />
            </Field>
            <Actions>
              <Button type="button" variant="ghost" disabled={checking !== null || (!ghToken && !ghSaved?.set)} onClick={() => check('github')}>
                {checking === 'github' && <Spinner />}
                {checking === 'github' ? 'Checking…' : 'Check token and access'}
              </Button>
            </Actions>
            <RepoResults c={ghCheck} />
          </div>
        )}

        {bb && (
          <div className="grid gap-4 pt-2 border-t border-line">
            <p className="text-sm font-medium text-ink">Bitbucket Cloud</p>
            <Field label="Workspace or repository access token" htmlFor="bbToken" hint="Permissions: Repositories Read · Pull requests Write · Webhooks Read and write. Add Repositories Admin to enforce the “can this person write?” check; without it anyone who can comment can trigger a review.">
              <SecretInput id="bbToken" value={bbToken} onChange={setBbToken} placeholder="ATCTT…" saved={bbSaved?.set ? bbSaved.value : undefined} />
            </Field>
            <Field label="Repositories" htmlFor="bbRepos" hint="workspace/repo, one per line or comma separated.">
              <Textarea id="bbRepos" mono rows={3} value={bbRepos} onChange={(e) => setBbRepos(e.target.value)} placeholder={'acme-workspace/web'} />
            </Field>
            <Actions>
              <Button type="button" variant="ghost" disabled={checking !== null || (!bbToken && !bbSaved?.set)} onClick={() => check('bitbucket')}>
                {checking === 'bitbucket' && <Spinner />}
                {checking === 'bitbucket' ? 'Checking…' : 'Check token and access'}
              </Button>
            </Actions>
            <RepoResults c={bbCheck} />
          </div>
        )}
        {error && <Notice tone="bad">{error}</Notice>}
      </Panel>
      <Actions>
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Spinner />}
          {busy ? 'Saving…' : 'Save and continue'}
        </Button>
        <span className="text-xs text-ink-3">Tokens are kept on the server only and never shown again.</span>
      </Actions>
    </form>
  );
}

/* ---------------- 3. models ---------------- */

const EFFORTS = [
  { v: 'high', label: 'high · default' },
  { v: 'medium', label: 'medium · cheaper' },
  { v: 'low', label: 'low' },
];

function Models({ status, save, onNext }: { status: SetupStatus; save: SaveFn; onNext: () => void }) {
  const claudeSaved = val(status, 'ANTHROPIC_API_KEY');
  const openaiSaved = val(status, 'OPENAI_API_KEY');
  const geminiSaved = val(status, 'GEMINI_API_KEY');
  const compatKeySaved = val(status, 'COMPAT_API_KEY');
  const noneYet = !status.models.gpt && !status.models.gemini && !status.models.compat;
  const [claude, setClaude] = useState(status.models.claude || noneYet);
  const [gpt, setGpt] = useState(status.models.gpt);
  const [gemini, setGemini] = useState(status.models.gemini);
  const [compat, setCompat] = useState(status.models.compat);
  const [geminiKey, setGeminiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState(val(status, 'GEMINI_MODEL')?.value || 'gemini-3.8-flash');
  const [geminiPrice, setGeminiPrice] = useState(val(status, priceKey(val(status, 'GEMINI_MODEL')?.value || 'gemini-3.8-flash'))?.value || '');
  const [compatUrl, setCompatUrl] = useState(val(status, 'COMPAT_BASE_URL')?.value || '');
  const [compatKey, setCompatKey] = useState('');
  const [compatModel, setCompatModel] = useState(val(status, 'COMPAT_MODEL')?.value || '');
  const [compatLabel, setCompatLabel] = useState(val(status, 'COMPAT_LABEL')?.value || '');
  const [compatMode, setCompatMode] = useState(val(status, 'COMPAT_STRUCTURED')?.value || 'object');
  const [compatPrice, setCompatPrice] = useState(val(status, priceKey(val(status, 'COMPAT_MODEL')?.value || 'x'))?.value || '');
  const [gc, setGc] = useState<ModelCheck | null>(null);
  const [xc, setXc] = useState<ModelCheck | null>(null);
  const [claudeKey, setClaudeKey] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [claudeModel, setClaudeModel] = useState(val(status, 'ANTHROPIC_MODEL')?.value || 'claude-opus-5-5');
  const [effort, setEffort] = useState(val(status, 'ANTHROPIC_EFFORT')?.value || 'high');
  const [openaiModel, setOpenaiModel] = useState(val(status, 'OPENAI_MODEL')?.value || 'gpt-5.5');
  const [openaiPrice, setOpenaiPrice] = useState(val(status, priceKey(val(status, 'OPENAI_MODEL')?.value || 'gpt-5.5'))?.value || '1.5/12');
  const [provider, setProvider] = useState(val(status, 'AI_PROVIDER')?.value || 'claude');
  const [cc, setCc] = useState<ModelCheck | null>(null);
  const [oc, setOc] = useState<ModelCheck | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const both = claude && gpt;
  const on = { claude, gpt, gemini, compat };
  const count = [claude, gpt, gemini, compat].filter(Boolean).length;
  const first = (['claude', 'gpt', 'gemini', 'compat'] as const).find((k) => on[k]) ?? 'claude';
  useEffect(() => {
    if (provider === 'both' && !both) setProvider(first);
    else if (provider === 'all' && count < 2) setProvider(first);
    else if ((provider === 'claude' || provider === 'gpt' || provider === 'gemini' || provider === 'compat') && !on[provider]) setProvider(first);
  }, [claude, gpt, gemini, compat, both, provider, first, count]); // eslint-disable-line react-hooks/exhaustive-deps
  // At least one provider stays on.
  const flip = (set: (f: (v: boolean) => boolean) => void, current: boolean) => set((v) => !v || (current && count === 1));

  const check = async (kind: 'anthropic' | 'openai' | 'gemini' | 'compat') => {
    setChecking(kind);
    setError(null);
    try {
      const body =
        kind === 'anthropic' ? { kind, secret: claudeKey, model: claudeModel }
        : kind === 'openai' ? { kind, secret: openaiKey, model: openaiModel }
        : kind === 'gemini' ? { kind, secret: geminiKey, model: geminiModel }
        : { kind, secret: compatKey, model: compatModel, baseUrl: compatUrl };
      const d = await postJson<ModelCheck>('/api/setup/check', body);
      ({ anthropic: setCc, openai: setOc, gemini: setGc, compat: setXc })[kind](d);
    } catch (err) {
      setError(errorText(err, 'The check failed.'));
    } finally {
      setChecking(null);
    }
  };

  const claudeOptions = useMemo(() => {
    const known = CLAUDE_MODELS.map((m) => m.id);
    const extra = (cc?.models ?? []).filter((id) => !known.some((k) => id === k || id.startsWith(`${k}-`)) && id.startsWith('claude-'));
    return [...CLAUDE_MODELS, ...extra.map((id) => ({ id, label: `${id} · no built-in price` }))];
  }, [cc]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const values: Record<string, string> = { AI_PROVIDER: provider };
      if (claude) {
        if (claudeKey) values.ANTHROPIC_API_KEY = claudeKey;
        else if (!claudeSaved?.set) throw new Error('Paste an Anthropic key, or switch Claude off.');
        values.ANTHROPIC_MODEL = claudeModel;
        values.ANTHROPIC_EFFORT = effort;
      } else if (claudeSaved?.set) values.ANTHROPIC_API_KEY = '';
      if (gpt) {
        if (openaiKey) values.OPENAI_API_KEY = openaiKey;
        else if (!openaiSaved?.set) throw new Error('Paste an OpenAI key, or switch ChatGPT off.');
        values.OPENAI_MODEL = openaiModel.trim() || 'gpt-5.5';
        values[priceKey(values.OPENAI_MODEL)] = openaiPrice.trim();
      } else if (openaiSaved?.set) values.OPENAI_API_KEY = '';
      if (gemini) {
        if (geminiKey) values.GEMINI_API_KEY = geminiKey;
        else if (!geminiSaved?.set) throw new Error('Paste a Gemini key, or switch Gemini off.');
        values.GEMINI_MODEL = geminiModel.trim() || 'gemini-3.8-flash';
        if (geminiPrice.trim()) values[priceKey(values.GEMINI_MODEL)] = geminiPrice.trim();
      } else if (geminiSaved?.set) values.GEMINI_API_KEY = '';
      if (compat) {
        if (!compatUrl.trim() || !compatModel.trim()) throw new Error('A compatible endpoint needs a base URL and a model.');
        values.COMPAT_BASE_URL = compatUrl.trim();
        values.COMPAT_MODEL = compatModel.trim();
        values.COMPAT_LABEL = compatLabel.trim();
        values.COMPAT_STRUCTURED = compatMode;
        if (compatKey) values.COMPAT_API_KEY = compatKey;
        if (compatPrice.trim()) values[priceKey(values.COMPAT_MODEL)] = compatPrice.trim();
      } else if (val(status, 'COMPAT_BASE_URL')?.set) {
        values.COMPAT_BASE_URL = '';
        values.COMPAT_MODEL = '';
      }
      await save(values);
      onNext();
    } catch (err) {
      setError(errorText(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  const est = mediumReviewUsd(CLAUDE_PRICES[claudeModel] ?? null);

  return (
    <form onSubmit={submit} className="grid gap-6 rise">
      <StepHead n={3} title="Models" lede="Choose who reviews: any of Claude, ChatGPT, Gemini, or an OpenAI-compatible endpoint. Each specialist agent runs on the model people pick, and a strong verifier model tries to disprove every serious finding before it is posted. Keys are checked against the provider before they are saved." />
      <Panel>
        <div className="flex flex-wrap gap-2">
          <Chip on={claude} onClick={() => flip(setClaude, claude)}>
            Claude
          </Chip>
          <Chip on={gpt} onClick={() => flip(setGpt, gpt)}>
            ChatGPT
          </Chip>
          <Chip on={gemini} onClick={() => flip(setGemini, gemini)}>
            Gemini
          </Chip>
          <Chip on={compat} onClick={() => flip(setCompat, compat)}>
            OpenAI-compatible
          </Chip>
        </div>

        {claude && (
          <div className="grid gap-4 pt-2 border-t border-line">
            <p className="text-sm font-medium text-ink">Claude</p>
            <Field label="Anthropic API key" htmlFor="claudeKey">
              <SecretInput id="claudeKey" value={claudeKey} onChange={setClaudeKey} placeholder="sk-ant-…" saved={claudeSaved?.set ? claudeSaved.value : undefined} />
            </Field>
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field label="Model" htmlFor="claudeModel" hint={est !== null ? `About ${money(est)} for a medium pull request.` : 'No built-in price: set PRICE_<MODEL> in Limits so the cap works.'}>
                <Select id="claudeModel" value={claudeModel} onChange={(e) => setClaudeModel(e.target.value)}>
                  {claudeOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Effort" htmlFor="effort" hint="Medium costs less and is a little quicker.">
                <Select id="effort" value={effort} onChange={(e) => setEffort(e.target.value)}>
                  {EFFORTS.map((o) => (
                    <option key={o.v} value={o.v}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Actions>
              <Button type="button" variant="ghost" disabled={checking !== null || (!claudeKey && !claudeSaved?.set)} onClick={() => check('anthropic')}>
                {checking === 'anthropic' && <Spinner />}
                {checking === 'anthropic' ? 'Checking…' : 'Check key'}
              </Button>
              {cc && <Result ok={cc.ok && cc.hasModel !== false}>{cc.message}</Result>}
            </Actions>
          </div>
        )}

        {gpt && (
          <div className="grid gap-4 pt-2 border-t border-line">
            <p className="text-sm font-medium text-ink">ChatGPT</p>
            <Field label="OpenAI API key" htmlFor="openaiKey">
              <SecretInput id="openaiKey" value={openaiKey} onChange={setOpenaiKey} placeholder="sk-…" saved={openaiSaved?.set ? openaiSaved.value : undefined} />
            </Field>
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field label="Model" htmlFor="openaiModel">
                <Input id="openaiModel" mono value={openaiModel} onChange={(e) => setOpenaiModel(e.target.value)} />
              </Field>
              <Field label="Price per million tokens, in/out" htmlFor="openaiPrice" hint="OpenAI models have no built-in price. Set one so the cost line and the cap work.">
                <Input id="openaiPrice" mono value={openaiPrice} onChange={(e) => setOpenaiPrice(e.target.value)} placeholder="1.5/12" />
              </Field>
            </div>
            <Actions>
              <Button type="button" variant="ghost" disabled={checking !== null || (!openaiKey && !openaiSaved?.set)} onClick={() => check('openai')}>
                {checking === 'openai' && <Spinner />}
                {checking === 'openai' ? 'Checking…' : 'Check key'}
              </Button>
              {oc && <Result ok={oc.ok && oc.hasModel !== false}>{oc.message}</Result>}
            </Actions>
          </div>
        )}

        {gemini && (
          <div className="grid gap-4 pt-2 border-t border-line">
            <p className="text-sm font-medium text-ink">Gemini</p>
            <Field label="Gemini API key" htmlFor="geminiKey">
              <SecretInput id="geminiKey" value={geminiKey} onChange={setGeminiKey} placeholder="AIza…" saved={geminiSaved?.set ? geminiSaved.value : undefined} />
            </Field>
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field label="Model" htmlFor="geminiModel">
                <Input id="geminiModel" mono value={geminiModel} onChange={(e) => setGeminiModel(e.target.value)} />
              </Field>
              <Field label="Price per million tokens, in/out" htmlFor="geminiPrice" hint="Optional. Without it the cost shows as unknown and the cap cannot apply.">
                <Input id="geminiPrice" mono value={geminiPrice} onChange={(e) => setGeminiPrice(e.target.value)} placeholder="0.3/2.5" />
              </Field>
            </div>
            <Actions>
              <Button type="button" variant="ghost" disabled={checking !== null || (!geminiKey && !geminiSaved?.set)} onClick={() => check('gemini')}>
                {checking === 'gemini' && <Spinner />}
                {checking === 'gemini' ? 'Checking…' : 'Check key'}
              </Button>
              {gc && <Result ok={gc.ok && gc.hasModel !== false}>{gc.message}</Result>}
            </Actions>
          </div>
        )}

        {compat && (
          <div className="grid gap-4 pt-2 border-t border-line">
            <p className="text-sm font-medium text-ink">OpenAI-compatible endpoint</p>
            <p className="text-xs text-ink-3">xAI, Mistral, DeepSeek, Groq, Together, OpenRouter, Azure OpenAI (…/openai/v1/), or a local Ollama (http://localhost:11434/v1).</p>
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field label="Base URL" htmlFor="compatUrl">
                <Input id="compatUrl" mono value={compatUrl} onChange={(e) => setCompatUrl(e.target.value)} placeholder="https://api.mistral.ai/v1" />
              </Field>
              <Field label="Name shown in comments" htmlFor="compatLabel">
                <Input id="compatLabel" value={compatLabel} onChange={(e) => setCompatLabel(e.target.value)} placeholder="Mistral" />
              </Field>
              <Field label="API key" htmlFor="compatKey" hint="Leave empty for a local server that needs none.">
                <SecretInput id="compatKey" value={compatKey} onChange={setCompatKey} placeholder="key" saved={compatKeySaved?.set ? compatKeySaved.value : undefined} />
              </Field>
              <Field label="Model" htmlFor="compatModel">
                <Input id="compatModel" mono value={compatModel} onChange={(e) => setCompatModel(e.target.value)} placeholder="mistral-large-latest" />
              </Field>
              <Field label="JSON support" htmlFor="compatMode" hint="Use strict schema only if the endpoint supports json_schema.">
                <Select id="compatMode" value={compatMode} onChange={(e) => setCompatMode(e.target.value)}>
                  <option value="object">JSON mode · default</option>
                  <option value="schema">strict schema</option>
                  <option value="none">plain text</option>
                </Select>
              </Field>
              <Field label="Price per million tokens, in/out" htmlFor="compatPrice" hint="Optional, for the cost line and the cap.">
                <Input id="compatPrice" mono value={compatPrice} onChange={(e) => setCompatPrice(e.target.value)} placeholder="2/6" />
              </Field>
            </div>
            <Actions>
              <Button type="button" variant="ghost" disabled={checking !== null || !compatUrl.trim()} onClick={() => check('compat')}>
                {checking === 'compat' && <Spinner />}
                {checking === 'compat' ? 'Checking…' : 'Check endpoint'}
              </Button>
              {xc && <Result ok={xc.ok && xc.hasModel !== false}>{xc.message}</Result>}
            </Actions>
          </div>
        )}

        <div className="grid gap-2 pt-2 border-t border-line">
          <span className="text-[13px] font-medium text-ink">When nobody picks a model</span>
          <Seg
            label="Default model"
            value={provider}
            onChange={setProvider}
            options={[
              { v: 'claude', label: 'Claude', off: !claude },
              { v: 'gpt', label: 'ChatGPT', off: !gpt },
              { v: 'gemini', label: 'Gemini', off: !gemini },
              { v: 'compat', label: compatLabel.trim() || 'Compatible', off: !compat },
              { v: 'all', label: 'All', off: count < 2 },
            ]}
          />
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
      </Panel>
      <Actions>
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Spinner />}
          {busy ? 'Saving…' : 'Save and continue'}
        </Button>
      </Actions>
    </form>
  );
}

/* ---------------- 4. limits ---------------- */

function Limits({ status, save, onNext }: { status: SetupStatus; save: SaveFn; onNext: () => void }) {
  const g = (k: string, d: string) => val(status, k)?.value || d;
  const [cap, setCap] = useState(g('MAX_COST_PER_REVIEW_USD', '2'));
  const [minSev, setMinSev] = useState(g('MIN_SEVERITY', 'medium'));
  const [maxInline, setMaxInline] = useState(g('MAX_INLINE_COMMENTS', '10'));
  const [large, setLarge] = useState(g('LARGE_CHANGE_LINES', '800'));
  const [maxIn, setMaxIn] = useState(g('MAX_INPUT_TOKENS', '120000'));
  const [maxOut, setMaxOut] = useState(g('MAX_OUTPUT_TOKENS', '16000'));
  const ALL_AGENTS = ['security', 'correctness', 'reliability', 'bloat'];
  const [mode, setMode] = useState(g('REVIEW_MODE', 'agents'));
  const [agents, setAgents] = useState<string[]>(g('AGENTS', ALL_AGENTS.join(',')).split(',').map((x) => x.trim()).filter((x) => ALL_AGENTS.includes(x)));
  const [verify, setVerify] = useState(g('VERIFY', 'on') !== 'off');
  const [verifierRef, setVerifierRef] = useState(g('MODEL_VERIFIER', ''));
  const [securityRef, setSecurityRef] = useState(g('MODEL_SECURITY', ''));
  const [depCheck, setDepCheck] = useState(g('DEPENDENCY_CHECK', 'on') !== 'off');
  const [history, setHistory] = useState(g('DEEP_HISTORY_DEPTH', '50'));
  const dbSaved = val(status, 'DATABASE_URL');
  const evSaved = val(status, 'INNGEST_EVENT_KEY');
  const sgSaved = val(status, 'INNGEST_SIGNING_KEY');
  const [dbUrl, setDbUrl] = useState('');
  const [eventKey, setEventKey] = useState('');
  const [signingKey, setSigningKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const model = g('ANTHROPIC_MODEL', 'claude-opus-5-5');
  const price = CLAUDE_PRICES[model] ?? null;
  const est = mediumReviewUsd(price);
  const worst = price ? ((Number(maxIn) || 120000) * price[0] + (Number(maxOut) || 16000) * price[1]) / 1e6 : null;
  const capN = Number(cap) || 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const refOk = (r: string) => !r.trim() || /^(claude|anthropic|gpt|openai|chatgpt|gemini|google|compat|compatible)(:[\w.\-/@]+)?$/i.test(r.trim());
      if (!refOk(verifierRef) || !refOk(securityRef)) throw new Error('A model override is "provider:model", e.g. claude:claude-opus-5-5 or gemini:gemini-3.8-flash.');
      if (mode === 'agents' && agents.length === 0) throw new Error('Keep at least one specialist agent on.');
      const values: Record<string, string> = {
        MAX_COST_PER_REVIEW_USD: cap, MIN_SEVERITY: minSev, MAX_INLINE_COMMENTS: maxInline, LARGE_CHANGE_LINES: large, MAX_INPUT_TOKENS: maxIn, MAX_OUTPUT_TOKENS: maxOut,
        REVIEW_MODE: mode === 'classic' ? 'classic' : '',
        AGENTS: agents.length === ALL_AGENTS.length ? '' : agents.join(','),
        VERIFY: verify ? '' : 'off',
        MODEL_VERIFIER: verifierRef.trim(),
        MODEL_SECURITY: securityRef.trim(),
        DEPENDENCY_CHECK: depCheck ? '' : 'off',
        DEEP_HISTORY_DEPTH: history.trim(),
      };
      if (dbUrl.trim()) values.DATABASE_URL = dbUrl.trim();
      if (eventKey.trim()) values.INNGEST_EVENT_KEY = eventKey.trim();
      if (signingKey.trim()) values.INNGEST_SIGNING_KEY = signingKey.trim();
      await save(values);
      onNext();
    } catch (err) {
      setError(errorText(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="grid gap-6 rise">
      <StepHead n={4} title="Cost and strictness" lede="The worst case is computed before any model is called: every chosen model reading the whole prompt and writing a full-length answer. Above the cap, the review is refused with the estimate." />
      <div className="grid grid-cols-[minmax(0,1fr)_280px] gap-5 max-md:grid-cols-1">
        <Panel>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Field label="Cost cap per review, USD" htmlFor="cap">
              <Input id="cap" type="number" min="0.05" step="0.05" value={cap} onChange={(e) => setCap(e.target.value)} />
            </Field>
            <Field label="Lowest severity posted" htmlFor="minSev">
              <Select id="minSev" value={minSev} onChange={(e) => setMinSev(e.target.value)}>
                <option value="medium">medium · default</option>
                <option value="low">low · more comments</option>
              </Select>
            </Field>
            <Field label="Inline comment cap" htmlFor="maxInline" hint="Worst first; the rest go in the summary.">
              <Input id="maxInline" type="number" min="1" max="50" value={maxInline} onChange={(e) => setMaxInline(e.target.value)} />
            </Field>
            <Field label="“Consider splitting” above, lines" htmlFor="large">
              <Input id="large" type="number" min="100" step="50" value={large} onChange={(e) => setLarge(e.target.value)} />
            </Field>
            <Field label="Max input tokens" htmlFor="maxIn" hint="Whole files are added smallest first while they fit.">
              <Input id="maxIn" type="number" min="10000" step="10000" value={maxIn} onChange={(e) => setMaxIn(e.target.value)} />
            </Field>
            <Field label="Max output tokens" htmlFor="maxOut">
              <Input id="maxOut" type="number" min="2000" step="1000" value={maxOut} onChange={(e) => setMaxOut(e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-4 pt-4 border-t border-line">
            <p className="text-sm font-medium text-ink">Review team</p>
            <Seg label="Review mode" value={mode} onChange={setMode} options={[{ v: 'agents', label: 'Specialist agents' }, { v: 'classic', label: 'One generalist (v2)' }]} />
            {mode === 'agents' && (
              <>
                <div className="flex flex-wrap gap-2">
                  {ALL_AGENTS.map((a) => (
                    <Chip key={a} on={agents.includes(a)} onClick={() => setAgents((l) => (l.includes(a) ? l.filter((x) => x !== a) : [...l, a]))}>
                      {a}
                    </Chip>
                  ))}
                </div>
                <div className="flex items-center gap-3">
                  <Switch on={verify} onClick={() => setVerify((v) => !v)} label="Verifier" />
                  <span className="text-[13px] text-ink-2">Verifier: tries to disprove each Medium-or-worse finding before it is posted, and drops the ones it refutes.</span>
                </div>
                <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
                  <Field label="Verifier model (optional)" htmlFor="verifierRef" hint="provider:model. Empty picks a strong model (Claude Opus when Claude has a key). Set another provider here for a cross-check.">
                    <Input id="verifierRef" mono value={verifierRef} onChange={(e) => setVerifierRef(e.target.value)} placeholder="claude:claude-opus-5-5" />
                  </Field>
                  <Field label="Security agent model (optional)" htmlFor="securityRef" hint="Empty uses the model people pick.">
                    <Input id="securityRef" mono value={securityRef} onChange={(e) => setSecurityRef(e.target.value)} placeholder="gemini:gemini-3.8-flash" />
                  </Field>
                </div>
              </>
            )}
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field label="Commits of history a deep review fetches" htmlFor="history" hint="For git_log and older versions of files. 1 turns history off.">
                <Input id="history" type="number" min="1" max="500" value={history} onChange={(e) => setHistory(e.target.value)} />
              </Field>
              <div className="flex items-center gap-3 pt-6">
                <Switch on={depCheck} onClick={() => setDepCheck((v) => !v)} label="Dependency check" />
                <span className="text-[13px] text-ink-2">Look up added packages on OSV.dev (sends only package names and versions).</span>
              </div>
            </div>
          </div>
          <div className="grid gap-4 pt-4 border-t border-line">
            <p className="text-sm font-medium text-ink">History and background jobs (optional)</p>
            <Field label="DATABASE_URL" htmlFor="dbUrl" hint="Any Postgres. Keeps reviews, findings, dismissals and the team’s memory.">
              <SecretInput id="dbUrl" value={dbUrl} onChange={setDbUrl} placeholder="postgres://…" saved={dbSaved?.set ? dbSaved.value : undefined} />
            </Field>
            <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
              <Field label="INNGEST_EVENT_KEY" htmlFor="eventKey" hint="Runs reviews in the background, one durable step per agent.">
                <SecretInput id="eventKey" value={eventKey} onChange={setEventKey} placeholder="event key" saved={evSaved?.set ? evSaved.value : undefined} />
              </Field>
              <Field label="INNGEST_SIGNING_KEY" htmlFor="signingKey">
                <SecretInput id="signingKey" value={signingKey} onChange={setSigningKey} placeholder="signkey-…" saved={sgSaved?.set ? sgSaved.value : undefined} />
              </Field>
            </div>
            <p className="text-xs text-ink-3">
              History: {status.services.history ? 'on' : 'off'} · Background jobs: {status.services.jobs ? 'on' : 'off'}. Both take effect after a restart on hosts whose settings live in the environment.
            </p>
          </div>
          {error && <Notice tone="bad">{error}</Notice>}
        </Panel>
        <Panel className="self-start">
          <div>
            <p className="text-xs text-ink-3">Medium pull request, {model}</p>
            <p className="mt-1 text-[32px] leading-none tracking-[-0.03em] num text-ink">{money(est)}</p>
            <p className="mt-1.5 text-xs text-ink-2">about 14 files, 500 lines</p>
          </div>
          <div className="pt-4 border-t border-line">
            <p className="text-xs text-ink-3">Worst case the cap checks</p>
            <p className="mt-1 text-[22px] leading-none tracking-[-0.02em] num text-ink">{money(worst)}</p>
            <p className={cn('mt-1.5 text-xs', worst !== null && capN > 0 && worst > capN ? 'text-medium' : 'text-ink-2')}>
              {worst === null ? 'No built-in price for this model.' : worst > capN ? `Above the ${money(capN, 2)} cap: the largest reviews will be refused. That is often fine.` : `Under the ${money(capN, 2)} cap.`}
            </p>
          </div>
        </Panel>
      </div>
      <Actions>
        <Button type="submit" size="lg" disabled={busy}>
          {busy && <Spinner />}
          {busy ? 'Saving…' : 'Save and continue'}
        </Button>
      </Actions>
    </form>
  );
}

/* ---------------- 5. trigger ---------------- */

function Trigger({ status, save, onNext, suggestedOrigin, onLocalhost }: { status: SetupStatus; save: SaveFn; onNext: () => void; suggestedOrigin: string | null; onLocalhost: boolean }) {
  const savedUrl = val(status, 'WEBHOOK_BASE_URL')?.value || '';
  const secretSaved = val(status, 'WEBHOOK_SECRET');
  const [cmd, setCmd] = useState(status.command);
  const [baseUrl, setBaseUrl] = useState(savedUrl || suggestedOrigin || '');
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [switched, setSwitched] = useState<{ on: number; total: number } | null>(null);
  const [savedOnce, setSavedOnce] = useState(status.webhookReady);

  const urlState = (() => {
    if (!baseUrl.trim()) return { ok: false, msg: 'https, origin only, no path. Not localhost.' };
    try {
      const u = new URL(baseUrl.trim());
      if (u.protocol !== 'https:') return { ok: false, msg: 'Must be https.' };
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return { ok: false, msg: 'A code host cannot reach localhost. Use the deployed address.' };
      if (u.pathname !== '/' || u.search || u.hash) return { ok: false, msg: 'Origin only: drop the path.' };
      return { ok: true, msg: `Webhooks will go to ${u.origin}/api/webhooks/github and /bitbucket` };
    } catch {
      return { ok: false, msg: 'Not a valid address.' };
    }
  })();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const values: Record<string, string> = { REVIEW_COMMAND: cmd.trim() };
      if (baseUrl.trim()) {
        if (!urlState.ok) throw new Error(urlState.msg);
        values.WEBHOOK_BASE_URL = baseUrl.trim();
        if (secret) values.WEBHOOK_SECRET = secret;
        else if (!secretSaved?.set) throw new Error('Generate a webhook secret.');
      }
      await save(values);
      setSavedOnce(true);
    } catch (err) {
      setError(errorText(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 rise">
      <StepHead n={5} title="Comment trigger" lede="The word people type on a pull request. For it to reach this server, the code host needs a public https address and a secret to sign each call with. The web page works without this; the comment trigger does not." />
      <form onSubmit={submit} className="grid gap-5">
        <Panel>
          <div className="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <Field label="Trigger comment" htmlFor="cmd" hint="On a line of its own. A slash command never pings a real account.">
              <Input id="cmd" mono value={cmd} onChange={(e) => setCmd(e.target.value)} />
            </Field>
            <Field label="This server’s public address" htmlFor="baseUrl" hint={urlState.msg} status={baseUrl.trim() ? (urlState.ok ? 'ok' : 'err') : undefined}>
              <Input id="baseUrl" mono type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://review.acme.dev" />
            </Field>
          </div>
          <Field label="Webhook secret" htmlFor="whSecret" hint={secretSaved?.set && !secret ? `A secret is saved (${secretSaved.value}). Generate a new one only if you want every repository re-switched.` : '32 random bytes as hex, made in this browser. The code host signs every call with it.'}>
            <div className="flex gap-2">
              <Input id="whSecret" mono readOnly value={secret} placeholder={secretSaved?.set ? 'saved · press Generate to replace' : 'press Generate'} />
              <Button type="button" variant="ghost" onClick={() => setSecret(randomHex(32))}>
                Generate
              </Button>
            </div>
          </Field>
          {onLocalhost && !savedUrl && (
            <Notice>
              You are running on <code>localhost</code>. Save the trigger word now; come back and add the public address once the app is deployed. Reviews from this page already work.
            </Notice>
          )}
          {error && <Notice tone="bad">{error}</Notice>}
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner />}
              {busy ? 'Saving…' : 'Save'}
            </Button>
            {savedOnce && <Result ok={true}>Saved.</Result>}
          </Actions>
        </Panel>
      </form>

      <Panel>
        <div>
          <p className="text-sm font-medium text-ink">Switch repositories on</p>
          <p className="mt-1 text-[13.5px] text-ink-2">
            Switching on installs this app’s webhook on the repository. From then on, commenting <Kbd>{cmd || status.command}</Kbd> on a pull request there starts a review. Switching off removes it.
          </p>
        </div>
        {status.webhookReady ? <RepoSwitches onChange={setSwitched} /> : <p className="text-sm text-ink-3">Save a public address and secret above to switch repositories on.</p>}
        {switched && switched.total > 0 && (
          <p className="text-xs text-ink-3">
            {switched.on} of {switched.total} switched on.
          </p>
        )}
      </Panel>
      <Actions>
        <Button size="lg" onClick={onNext}>
          Continue to the first review
        </Button>
        {!status.webhookReady && <span className="text-xs text-ink-3">You can skip this and come back after deploying.</span>}
      </Actions>
    </div>
  );
}

/* ---------------- 6. first review ---------------- */

function FirstReview({ status, onNext }: { status: SetupStatus; onNext: () => void }) {
  const [got, setGot] = useState(false);
  const first = status.repos[0];
  return (
    <div className="grid gap-6 rise">
      <StepHead
        n={6}
        title="Your first review"
        lede={
          <>
            Paste a link to any open pull request in {first ? <code className="text-ink">{first.owner}/{first.repo}</code> : 'a listed repository'} and preview the review. Nothing is posted; you see exactly what the bot would leave, with the model, the time and the cost.
          </>
        }
      />
      <Panel>
        <ReviewForm mode="onboarding" onResult={() => setGot(true)} />
      </Panel>
      <Actions>
        <Button size="lg" onClick={onNext} variant={got ? 'primary' : 'ghost'}>
          {got ? 'Finish setup' : 'Skip for now'}
        </Button>
      </Actions>
    </div>
  );
}

/* ---------------- 7. done ---------------- */

function Done({ status }: { status: SetupStatus }) {
  const [copied, setCopied] = useState(false);
  const hosts = [status.hosts.github && 'GitHub', status.hosts.bitbucket && 'Bitbucket'].filter(Boolean).join(' and ');
  const models = [status.models.claude && 'Claude', status.models.gpt && 'ChatGPT', status.models.gemini && 'Gemini', status.models.compat && 'a compatible model'].filter(Boolean).join(', ');
  const both = status.models.claude && status.models.gpt;
  const cmd = status.command;
  const message = `We have an AI reviewer on ${hosts || 'our'} pull requests.

How to use it
- Comment  ${cmd}  on a line of its own. The review posts in about a minute.${both ? `\n- ${cmd} claude / ${cmd} gpt picks a model. ${cmd} both runs them side by side.` : ''}
- Comment it again after you push fixes. It updates its own comments and keeps anything you replied to.
- Only people with write access can trigger it.

What you get
- Inline comments on the changed lines, worst first, and one summary with the verdict, suggested tests, skipped files, the commit, the model and the cost.

What it is not
- Not a gate. Nothing blocks a merge.
- Not a clean bill. "No findings" does not mean the change is defect-free.
Cost is capped at $${status.limits.maxCostUsd} a review.`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  const tiles: [string, string][] = [
    ['Code host', hosts || 'none'],
    ['Repositories', `${status.repos.length} listed`],
    ['Models', models || 'none'],
    ['Cost cap', `$${status.limits.maxCostUsd} a review`],
    ['Comment trigger', status.webhookReady ? `${cmd} · ready` : `${cmd} · after deploy`],
    ['Sign-in', status.steps.account ? 'admin set' : 'not set'],
  ];

  return (
    <div className="grid gap-6 rise">
      <div className="max-w-[640px]">
        <span className="font-mono text-xs tracking-[0.04em] uppercase text-ink-3">All set</span>
        <h1 className="mt-3 text-[clamp(34px,5vw,52px)] leading-[1.04] tracking-[-0.04em] text-ink">Your next pull request has a second reviewer.</h1>
        <p className="mt-4 text-[17px] text-ink-2 leading-relaxed">Here is what is configured. Come back to Settings any time; each step re-checks what it saves.</p>
      </div>
      <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
        {tiles.map(([k, v]) => (
          <div key={k} className="bg-surface border border-line rounded-[14px] px-5 py-4">
            <p className="text-xs text-ink-3">{k}</p>
            <p className="mt-1 text-[15px] font-medium text-ink">{v}</p>
          </div>
        ))}
      </div>
      <Panel>
        <div className="flex items-center justify-between gap-4">
          <p className="text-sm font-medium text-ink">Tell the team</p>
          <Button type="button" variant="ghost" size="sm" onClick={copy}>
            {copied ? 'Copied' : 'Copy message'}
          </Button>
        </div>
        <pre className="review-text font-mono text-xs leading-relaxed text-ink-2 bg-bg border border-line rounded-lg p-4">{message}</pre>
      </Panel>
      <Actions>
        <a href="/" className="inline-flex items-center h-12 px-6 rounded-xl bg-ink text-bg text-[15px] font-medium hover:opacity-85">
          Go to reviews
        </a>
        <a href="/guide" className="inline-flex items-center h-12 px-6 rounded-xl border border-line-strong text-ink text-[15px] font-medium hover:bg-surface">
          Open the team guide
        </a>
      </Actions>
    </div>
  );
}
