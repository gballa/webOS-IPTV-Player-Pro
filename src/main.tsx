import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { I18nProvider } from './i18n';
import { StorageService } from './services/StorageService';

const initialSettings = StorageService.getSettings();

createRoot(document.getElementById('root')!).render(
  <I18nProvider initialLocale={initialSettings.activeLanguage}>
    <App />
  </I18nProvider>,
);
