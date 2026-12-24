import { createRoot } from 'react-dom/client';
import '@fontsource-variable/dm-sans';
import '@fontsource-variable/plus-jakarta-sans';
import './styles/base.css';
import './styles/app.css';
import './styles/home.css';
import './styles/account.css';
import './styles/genie.css';
import './styles/commerce.css';
import './styles/tracking.css';
import { App } from './App.js';

createRoot(document.getElementById('root')!).render(<App />);
