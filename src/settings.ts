export const currentSettings: AppSettings = {
  allowMultiple: false,
  fullWidthMarkdown: true, vimMode: false, lastTabAction: 'new', autoSaveEnabled: false, autoSaveMinutes: 3,
  autoSaveBytes: 2048, backupEnabled: true, wrapMode: 'window', wrapColumns: 40,
};

const navButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.settings-nav button')];

function markSection(id: string) {
  for (const button of navButtons()) button.setAttribute('aria-current', String(button.dataset.section === id));
}

// 左の分類は、右の領域の該当位置へ移動する。スクロール位置に合わせて選択中の分類も変える。
function initializeNavigation() {
  let clickedUntil = 0;
  const pane = document.getElementById('settings-pane')!;
  for (const button of navButtons()) {
    button.addEventListener('click', () => {
      const section = document.getElementById(button.dataset.section!)!;
      clickedUntil = Date.now() + 700;
      pane.scrollTop = section.offsetTop;
      markSection(section.id);
    });
  }
  pane.addEventListener('scroll', () => {
    if (Date.now() < clickedUntil) return;
    const sections = [...pane.querySelectorAll<HTMLElement>('.settings-section')];
    const atEnd = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 4;
    const current = atEnd ? sections[sections.length - 1] : sections.filter((section) => section.offsetTop <= pane.scrollTop + 24).pop() ?? sections[0];
    markSection(current.id);
  });
}

const field = <T extends HTMLInputElement | HTMLSelectElement>(id: string) => document.getElementById(id) as T;

let checkingRegistration = false;
async function updateRegistration(action: 'status' | 'register' | 'remove' | 'defaults') {
  if (checkingRegistration) return;
  checkingRegistration = true;
  const status = document.getElementById('open-with-status')!;
  const register = document.querySelector<HTMLButtonElement>('#open-with-register')!;
  const remove = document.querySelector<HTMLButtonElement>('#open-with-remove')!;
  const defaults = document.querySelector<HTMLButtonElement>('#markdown-defaults')!;
  defaults.disabled = true;
  register.disabled = remove.disabled = true;
  status.textContent = action === 'status' ? '登録状況を確認中…' : '登録情報を更新中…';
  try {
    const result = await window.desktop.openWith(action);
    if (!result.ok) throw new Error(result.error);
    const { registered, path } = result.value;
    status.textContent = registered ? '登録済み　' + path : path ? '現在の登録先　' + path :
      action === 'remove' ? '登録を解除しました。' : '未登録';
    register.textContent = path && !registered ? 'このアプリで再登録する' : '登録する';
    register.disabled = registered;
    remove.disabled = !registered;
    defaults.disabled = false;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : String(error);
  } finally { checkingRegistration = false; }
}

export function openSettings() {
  void updateRegistration('status');
  field<HTMLInputElement>('setting-vim').checked = currentSettings.vimMode;
  field('setting-last-tab').value = currentSettings.lastTabAction;
  field<HTMLInputElement>('setting-multiple').checked = currentSettings.allowMultiple;
  field<HTMLInputElement>('setting-autosave').checked = currentSettings.autoSaveEnabled;
  field('setting-minutes').value = String(currentSettings.autoSaveMinutes);
  field('setting-bytes').value = String(currentSettings.autoSaveBytes);
  field<HTMLInputElement>('setting-backup').checked = currentSettings.backupEnabled;
  field('setting-wrap').value = currentSettings.wrapMode;
  field('setting-columns').value = String(currentSettings.wrapColumns);
  document.getElementById('settings-error')!.textContent = '';
  document.getElementById('settings-pane')!.scrollTop = 0;
  markSection('settings-section-save');
  (document.getElementById('settings-dialog') as HTMLDialogElement).showModal();
}

export function initializeSettings(apply: (settings: AppSettings) => Promise<void>, focusEditor: () => void) {
  const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
  initializeNavigation();
  document.getElementById('markdown-defaults')!.addEventListener('click', () => void updateRegistration('defaults'));
  document.getElementById('open-with-register')!.addEventListener('click', () => void updateRegistration('register'));
  document.getElementById('open-with-remove')!.addEventListener('click', () => void updateRegistration('remove'));
  document.getElementById('settings-cancel')!.addEventListener('click', () => dialog.close());
  document.getElementById('settings-form')!.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = document.getElementById('settings-save') as HTMLButtonElement;
    submit.disabled = true;
    try {
      await apply({
        ...currentSettings,
        allowMultiple: field<HTMLInputElement>('setting-multiple').checked,
        vimMode: field<HTMLInputElement>('setting-vim').checked,
        lastTabAction: field<HTMLSelectElement>('setting-last-tab').value as AppSettings['lastTabAction'],
        autoSaveEnabled: field<HTMLInputElement>('setting-autosave').checked,
        autoSaveMinutes: Number(field('setting-minutes').value),
        autoSaveBytes: Number(field('setting-bytes').value),
        backupEnabled: field<HTMLInputElement>('setting-backup').checked,
        wrapMode: field<HTMLSelectElement>('setting-wrap').value as AppSettings['wrapMode'],
        wrapColumns: Number(field('setting-columns').value),
      });
      dialog.close();
      focusEditor();
    } catch (error) { document.getElementById('settings-error')!.textContent = String(error instanceof Error ? error.message : error); }
    finally { submit.disabled = false; }
  });
}
