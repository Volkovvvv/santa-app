import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Download, Play, Snowflake } from 'lucide-react';

const instagram = 'https://www.instagram.com/ded.moroz.pozdravlaet.vas/';
const feedback = 'https://ig.me/m/ded.moroz.pozdravlaet.vas';
const token = /^\/v\/([A-Za-z0-9_-]{43})\/?$/.exec(location.pathname)?.[1];
const api = token ? `/api/greeting/${token}` : null;
const demo = import.meta.env.DEV && /^\/(?:demo\/?)?$/.test(location.pathname);

interface Greeting {
  name: string;
  coverUrl: string;
  videoUrl: string;
  downloadUrl: string;
}

type PageState = { status: 'loading' | 'closed' | 'error' } | { status: 'ready'; greeting: Greeting };

async function loadGreeting(signal: AbortSignal): Promise<PageState> {
  if (demo) {
    const { default: greeting } = await import('./demo');
    return { status: 'ready', greeting };
  }
  if (!api) return { status: 'closed' };

  const response = await fetch(api, { signal, cache: 'no-store' });
  if (response.status === 404) return { status: 'closed' };
  if (!response.ok) return { status: 'error' };
  const { name, coverUrl } = await response.json() as Pick<Greeting, 'name' | 'coverUrl'>;
  return { status: 'ready', greeting: {
    name, coverUrl, videoUrl: `${api}/play`, downloadUrl: `${api}/download`,
  } };
}

const flakes = [
  [5, 2, 22, -9], [10, 4, 33, -18], [16, 2, 28, -6], [21, 3, 25, -14],
  [27, 2, 36, -22], [34, 3, 24, -12], [41, 2, 34, -28], [47, 2, 28, -11],
  [53, 3, 26, -21], [59, 2, 29, -7], [66, 3, 36, -25], [73, 2, 21, -11],
  [79, 3, 30, -23], [85, 2, 25, -4], [91, 4, 32, -19], [97, 2, 23, -13],
];

function Atmosphere() {
  return (
    <div className="atmosphere" aria-hidden="true">
      <div className="residence" />
      <div className="snow">
        {flakes.map(([left, size, duration, delay]) => (
          <span key={left} style={{
            left: `${left}%`, width: size, height: size,
            animationDuration: `${duration}s`, animationDelay: `${delay}s`,
          }} />
        ))}
      </div>
    </div>
  );
}

function Flourish({ className = '' }: { className?: string }) {
  return <div className={`flourish ${className}`} aria-hidden="true"><i /><b /><i /></div>;
}

function ResidenceHeader() {
  return (
    <header className="residence-header">
      <div className="crest" aria-hidden="true">
        <i />
        <span><Snowflake size={20} strokeWidth={1.35} /></span>
        <i />
      </div>
      <p>Резиденция Деда Мороза</p>
    </header>
  );
}

function OrderLink() {
  return (
    <a className="order-link" href={instagram} target="_blank" rel="noopener noreferrer">
      Заказать своё поздравление
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
}

function Film({ greeting }: { greeting: Greeting }) {
  const film = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState(false);
  const [active, setActive] = useState(false);

  function play(scrollToPlayer: boolean) {
    const video = film.current;
    if (!video) return;

    setError(false);
    setStarted(true);
    video.controls = true;
    if (!video.hasAttribute('src') || video.error) {
      video.src = greeting.videoUrl;
      video.load();
    } else if (video.ended) {
      video.currentTime = 0;
    }
    void video.play().catch((reason: unknown) => {
      if (!(reason instanceof DOMException) || reason.name !== 'AbortError') setError(true);
    });
    if (scrollToPlayer) video.scrollIntoView({ block: 'center', inline: 'nearest' });
    requestAnimationFrame(() => video.focus({ preventScroll: true }));
  }

  return (
    <>
      <div className="film-frame">
        <div className="film-window">
          <video
            ref={film}
            className={started ? 'visible' : 'invisible'}
            poster={started ? greeting.coverUrl : undefined}
            preload="none"
            playsInline
            controls={started}
            aria-label="Новогоднее видеопоздравление"
            onPlaying={() => { setActive(true); setError(false); }}
            onPause={() => setActive(false)}
            onError={() => { setError(true); setActive(false); }}
            onEnded={() => { setFinished(true); setActive(false); }}
          />
          {!started && (
            <button type="button" className="film-cover" onClick={() => play(false)} aria-label="Воспроизвести видео">
              <img src={greeting.coverUrl} width="1280" height="720" fetchPriority="high" alt="" />
              <span className="cover-name">Для тебя, {greeting.name}</span>
              <span className="play-medallion"><Play size={26} fill="currentColor" aria-hidden="true" /></span>
            </button>
          )}
        </div>
        <span className="corner top-left" aria-hidden="true" />
        <span className="corner top-right" aria-hidden="true" />
        <span className="corner bottom-left" aria-hidden="true" />
        <span className="corner bottom-right" aria-hidden="true" />
      </div>
      <div className="film-actions flex flex-col items-stretch justify-center gap-3 sm:flex-row">
        <button type="button" className="action action-primary" onClick={() => play(true)} disabled={active}>
          <Play size={16} fill="currentColor" aria-hidden="true" />
          {active ? 'Видео воспроизводится' : error ? 'Повторить воспроизведение' : 'Смотреть поздравление'}
        </button>
        <a className="action action-secondary" href={greeting.downloadUrl} download="novogodnee-pozdravlenie.mp4">
          <Download size={18} aria-hidden="true" />
          Сохранить видео на память
        </a>
      </div>
      {error && <p className="player-error" role="status">Не удалось загрузить видео. Попробуй ещё раз или открой ссылку в браузере.</p>}
      <div aria-live="polite">
        {finished && (
          <div className="feedback">
            <p>Хочешь рассказать, как тебе поздравление?</p>
            <a href={feedback} target="_blank" rel="noopener noreferrer">
              Поделиться впечатлениями <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    </>
  );
}

function Invitation({ greeting }: { greeting: Greeting }) {
  return (
    <main className="invitation mx-auto w-full text-center">
      <div className="welcome">
        <span className="star star-left" aria-hidden="true">✧</span>
        <span className="star star-right" aria-hidden="true">✦</span>
        <h1>С Новым годом,<br /><em>{greeting.name}!</em></h1>
        <p>Для тебя пришло волшебное новогоднее послание!</p>
      </div>
      <Film greeting={greeting} />
      <div className="signature">
        <Flourish />
        <p>С любовью,<br /><em>Дедушка Мороз</em></p>
      </div>
    </main>
  );
}

function LoadingInvitation() {
  return (
    <main className="invitation mx-auto w-full text-center" aria-busy="true">
      <p className="sr-only" role="status">Открываем поздравление…</p>
      <div aria-hidden="true">
        <div className="welcome">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-copy" />
        </div>
        <div className="film-frame"><div className="film-window skeleton" /></div>
      </div>
    </main>
  );
}

export function App() {
  const [state, setState] = useState<PageState>({ status: api || demo ? 'loading' : 'closed' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api && !demo) return;
    const controller = new AbortController();
    void loadGreeting(controller.signal).then(result => {
      if (!controller.signal.aborted) setState(result);
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: 'error' });
    });
    return () => controller.abort();
  }, [attempt]);

  return (
    <div className="page">
      <Atmosphere />
      <ResidenceHeader />
      {state.status === 'ready' && <Invitation greeting={state.greeting} />}
      {state.status === 'loading' && <LoadingInvitation />}
      {(state.status === 'closed' || state.status === 'error') && (
        <main className="invitation notice mx-auto w-full text-center">
          <Flourish />
          <h1>{state.status === 'error' ? 'Не удалось открыть послание' : token ? 'Это послание недоступно' : 'Чудо ждёт тебя'}</h1>
          <p>{state.status === 'error' ? 'Попробуй открыть поздравление ещё раз.' : token
            ? 'Проверь ссылку из сообщения или напиши в резиденцию.'
            : 'Чтобы посмотреть поздравление, открой персональную ссылку из сообщения.'}</p>
          {state.status === 'error' && (
            <button type="button" className="action action-primary" onClick={() => {
              setState({ status: 'loading' });
              setAttempt(current => current + 1);
            }}>Попробовать снова</button>
          )}
        </main>
      )}
      <footer className="footer mx-auto w-full text-center">
        <OrderLink />
      </footer>
    </div>
  );
}
