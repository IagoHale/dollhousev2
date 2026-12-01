import './styles.css';
import { App } from './App';

async function boot(): Promise<void> {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement | null;
  if (!canvas) {
    showFatal('A tela do mundo não foi encontrada.');
    return;
  }

  try {
    const app = new App(canvas);
    await app.init();
    (window as unknown as { caixa?: App }).caixa = app;
  } catch (error) {
    console.error('[caixa] falha ao iniciar', error);
    const message =
      error instanceof Error ? error.message : 'Erro inesperado ao iniciar o WebGL.';
    showFatal(message);
  }
}

function showFatal(message: string): void {
  const boot = document.getElementById('boot');
  if (!boot) return;
  boot.hidden = false;
  boot.classList.remove('is-hidden');
  boot.innerHTML = `
    <span class="boot-logo ico" data-fatal-mark>!</span>
    <span class="boot-word">sem mundo</span>
    <p class="boot-error">${message.replace(/[<>&]/g, '')}</p>
    <p class="boot-error small">O caixa precisa de WebGL 2. Tente atualizar o navegador ou ativar a aceleração de hardware.</p>
  `;
}

void boot();
