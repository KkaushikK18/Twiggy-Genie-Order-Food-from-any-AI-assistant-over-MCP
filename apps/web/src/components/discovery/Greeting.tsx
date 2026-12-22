import { useEffect, useState } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { istParts, mealFor } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export function Greeting() {
  const { user, meal, askGenie, open } = useApp();
  const now = useClock();
  const p = istParts(now);
  const period = (meal?.meal ?? mealFor(p.hour)).toUpperCase();
  const first = user?.name?.trim().split(/\s+/)[0];
  const city = user?.address?.city;
  const w = meal?.weather;
  const line = !user
    ? 'Tell me what you feel like. I’ll find it.'
    : w?.rain
      ? `${w.forecast ? 'Rain is forecast' : 'It’s raining'} in ${city}. Something hot?`
      : w && w.temperature >= 32
        ? `It’s ${w.temperature}°C in ${city}. Something cool?`
        : w && w.temperature < 18
          ? `It’s ${w.temperature}°C out. Something warm?`
          : `${(meal?.meal ?? mealFor(p.hour)).replace(/ time$/i,'')} time${city ? ' in ' + city : ''}. Want a few picks?`;
  return (
    <section className="welcome-row" aria-labelledby="welcome-heading">
      <div>
        <p className="eyebrow">
          {p.weekday}, {p.day} <span>·</span> {p.time} <span>·</span> {period}
        </p>
        <h1 id="welcome-heading">
          What are we craving{first ? ', ' : ' '}
          <span>{first ? first + '?' : 'today?'}</span>
        </h1>
      </div>
      <div className="nudge-wrap now">
        <button
          className="genie-nudge"
          onClick={() => (user ? askGenie('What should I eat now?') : open({ kind: 'auth', mode: 'signup' }))}
        >
          <span className="genie-emblem">
            <img src={MASCOT.medium} alt="" width={48} height={48} />
          </span>
          <span className="nudge-copy">
            <strong>Genie has a feeling</strong>
            <span>{line}</span>
            <b>
              Show me options <ArrowRight size={14} />
            </b>
          </span>
          <ChevronRight className="nudge-arrow" size={17} />
        </button>
        {w && (
          <a
            className="weather-credit"
            href={w.forecast ? 'https://www.met.no/en/free-meteorological-data/Licensing-and-crediting' : 'https://open-meteo.com/'}
            target="_blank"
            rel="noreferrer"
          >
            Weather: {w.forecast ? 'MET Norway forecast · CC BY 4.0' : 'Open-Meteo'}
          </a>
        )}
      </div>
    </section>
  );
}
