import { render } from 'preact';
import './styles/fonts.css';
import './styles/app.css';
import { App } from './App.tsx';

const root = document.getElementById('root');
if (root) {
  render(<App />, root);
}
