import { createRoot } from 'react-dom/client';
import { App } from './app';
import '@xyflow/react/dist/style.css';
import './style.css';
import './pages.css';
import './observation.css';

const target = document.getElementById('root');
if (target) createRoot(target).render(<App />);
