import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronRight, Clock3, Mic, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { istParts, mealFor, rupees, STATUS_LABEL } from '../../services/format.js';
import { MASCOT } from '../../services/images.js';
import { navigate } from '../../services/router.js';

// Illustrative catalogue entries D0101, D0702 and D0151. Live results require a profile.
const examples = [
  {
    label: 'Spicy veg',
    prompt: 'Spicy veg under ₹300, no peanuts',
    name: 'Pav Bhaji',
    image: 'pav-bhaji',
    price: 143,
    city: 'Pune',
    detail: 'Spice 4/5 · Vegetarian',
  },
  {
    label: 'Breakfast',
    prompt: 'Mild South Indian breakfast under ₹300',
    name: 'Masala Dosa',
    image: 'masala-dosa',
    price: 286,
    city: 'Pune',
    detail: 'Spice 1/5 · Vegetarian',
  },
  {
    label: 'Dessert',
    prompt: 'Kuch meetha chahiye under ₹150',
    name: 'Rasmalai',
    image: 'rasmalai',
    price: 148,
    city: 'Bengaluru',
    detail: 'Contains dairy & tree nuts',
  },
];

export function Greeting({ startChat }: { startChat: () => void }) {
  const { user, meal, askGenie, open, orders, genieBusy } = useApp();
  const [now, setNow] = useState(() => new Date());
  const [index, setIndex] = useState(0);
  const [text, setText] = useState('');
  const example = examples[index]!;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const p = istParts(now);
  const period = meal?.meal ?? mealFor(p.hour);
  const first = user?.name?.trim().split(/\s+/)[0];
  const w = meal?.weather;
  const suggestion = w?.rain
    ? w.forecast
      ? 'Rain expected · Warm picks'
      : 'Rainy day · Warm picks'
    : w && w.temperature >= 32
      ? w.temperature + '°C · Cool picks'
      : w && w.temperature < 18
        ? w.temperature + '°C · Warm picks'
        : 'Ideas for ' + period.toLowerCase();
  const active = orders.find((o) => !['DELIVERED', 'CANCELLED'].includes(o.status));

  return (
    <>
      {user && active && (
        <button className="order-ribbon" onClick={() => navigate('/orders/' + active.order_id)}>
          <Clock3 size={17} /> {STATUS_LABEL[active.status]} <b>Track order</b>
          <ChevronRight size={16} />
        </button>
      )}
      <section className={'craving ' + (user ? 'member' : 'visitor')} aria-labelledby="welcome-heading">
        <div className="hero-copy">
          <div className="hero-kicker">
            <Sparkles size={16} /> {user ? [period, user.address?.city].filter(Boolean).join(' · ') : 'Genie · Your AI food assistant'}
          </div>
          <h1 id="welcome-heading">
            {user ? (
              <>
                What are we craving, <em>{first || 'friend'}?</em>
              </>
            ) : (
              <>
                Tell Genie what
                <br />
                you’re <em>craving.</em>
              </>
            )}
          </h1>
          {!user && (
            <p>Find food that fits your taste, budget and delivery time. Genie checks your diet and listed allergens along the way.</p>
          )}
          <form
            className="hero-prompt"
            onSubmit={(e) => {
              e.preventDefault();
              const prompt = text.trim();
              if (!prompt) {
                if (user) navigate('/genie');
                else startChat();
                return;
              }
              askGenie(prompt);
              if (user) setText('');
            }}
          >
            <input
              type="text"
              aria-label="Tell Genie what you want"
              maxLength={600}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={user ? 'What sounds good?' : 'Ask for a dish…'}
            />
            {user && (
              <button
                className="hero-mic"
                type="button"
                aria-label="Open voice ordering"
                onClick={() => open({ kind: 'genie', voice: true })}
              >
                <Mic size={19} />
              </button>
            )}
            <button type="submit" aria-label="Ask Genie about this request" disabled={genieBusy} className="hero-send">
              Ask Genie <ArrowRight size={17} />
            </button>
          </form>
          {user ? (
            <div className="hero-links">
              <span className="now">
                <button onClick={() => askGenie('What should I eat now?')}>
                  {suggestion} <ChevronRight size={14} />
                </button>
              </span>
              <button onClick={() => navigate('/genie')}>
                Chat with live bag <ArrowUpRight size={15} />
              </button>
              {w && (
                <a
                  className="credit"
                  target="_blank"
                  rel="noreferrer"
                  href={w.forecast ? 'https://www.met.no/en/free-meteorological-data/Licensing-and-crediting' : 'https://open-meteo.com/'}
                >
                  Weather · {w.forecast ? 'MET Norway forecast · CC BY 4.0' : 'Open-Meteo'}
                </a>
              )}
            </div>
          ) : (
            <div className="try-row" aria-label="Example requests">
              {examples.map((item, i) => (
                <button
                  key={item.name}
                  aria-pressed={index === i && text === item.prompt}
                  onClick={() => {
                    setIndex(i);
                    setText(item.prompt);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="hero-art">
          <Sparkles className="shine" aria-hidden="true" />
          <img className="chef" alt="" src={user ? MASCOT.medium : MASCOT.large} fetchPriority="high" />
          {!user && (
            <div className="example-pair" aria-live="polite">
              <div className="sample-question">“{example.prompt}”</div>
              <div className="sample-card">
                <img src={'/images/dishes/' + example.image + '.webp'} alt="" />
                <div>
                  <small>Example · {example.city}</small>
                  <strong>
                    {example.name} · {rupees(example.price)}
                  </strong>
                  <span>{example.detail}</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
      {!user && (
        <div className="assurances">
          <span>
            <ShieldCheck /> Dietary checks
          </span>
          <span>
            <Wallet /> Budget controls
          </span>
          <span>
            <Clock3 /> Delivery estimates
          </span>
          <span>
            <Check /> You approve every order
          </span>
        </div>
      )}
    </>
  );
}
