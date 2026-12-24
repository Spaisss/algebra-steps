import 'katex/dist/katex.min.css';
import { createRoot } from 'react-dom/client';
import './style.css';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);
