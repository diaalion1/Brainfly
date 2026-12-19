const host = document.querySelector<HTMLElement>('#app')!;
host.textContent = 'Starting local neural worker…';
void import('./app.ts').catch(error => {
  host.replaceChildren();
  const message = document.createElement('p');
  message.style.cssText = 'padding:32px;max-width:70ch;line-height:1.6';
  message.textContent = `Brainfly could not initialize its local neural worker: ${String(error)}. Use START.cmd and a modern browser, then reload. No live state was restored.`;
  host.append(message);
});
