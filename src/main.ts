import './ui/styles.css';
import { mountApp } from './ui';

mountApp(document.getElementById('app')!).catch((err) => {
  console.error(err);
  const el = document.getElementById('app');
  if (el) el.textContent = 'Something went wrong starting Snapling: ' + (err?.message ?? err);
});
