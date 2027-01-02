import { app, Menu, type MenuItemConstructorOptions } from 'electron'

/** Entries that the user interface carries out */
export type MenuAction = 'new' | 'open' | 'import' | 'save' | 'undo' | 'redo' | 'privacy' | 'ffmpeg' | 'usage' | 'de' | 'en'
/** The user interface knows the language and what is possible at the moment */
export interface MenuState { lang: 'de' | 'en', disabled: MenuAction[], hidden: MenuAction[] }

export const setMenu = ({ lang, disabled, hidden }: MenuState, run: (action: MenuAction) => void) => {
    const t = (de: string, en: string) => lang === 'de' ? de : en, mac = process.platform === 'darwin'
    // The page handles the keys itself, as they mean something else in a text field. macOS always registers them.
    const item = (id: MenuAction, label: string, accelerator?: string): MenuItemConstructorOptions =>
        ({ id, label, accelerator, registerAccelerator: false, enabled: !disabled.includes(id), visible: !hidden.includes(id), click: () => run(id) })
    const language = (id: 'de' | 'en', label: string): MenuItemConstructorOptions => ({ ...item(id, label), type: 'radio', checked: lang === id })
    const line: MenuItemConstructorOptions = { type: 'separator' }
    Menu.setApplicationMenu(Menu.buildFromTemplate([
        ...mac ? [{ role: 'appMenu' as const }] : [],
        { label: t('Datei', 'File'), submenu: [
            item('new', t('Neues Projekt', 'New project')), item('open', t('Projekt öffnen …', 'Open project …')), item('import', t('Route öffnen (XML, EPM) …', 'Open route (XML, EPM) …')), item('save', t('Speichern', 'Save'), 'CmdOrCtrl+S'),
            ...mac ? [] : [line, { role: 'quit' as const, label: t('Beenden', 'Quit') }]
        ] },
        { label: t('Bearbeiten', 'Edit'), submenu: [
            item('undo', t('Rückgängig', 'Undo'), 'CmdOrCtrl+Z'), item('redo', t('Wiederholen', 'Redo'), 'CmdOrCtrl+Shift+Z'), line,
            { role: 'cut', label: t('Ausschneiden', 'Cut') }, { role: 'copy', label: t('Kopieren', 'Copy') }, { role: 'paste', label: t('Einfügen', 'Paste') }, { role: 'selectAll', label: t('Alles auswählen', 'Select all') },
            { ...line, visible: !hidden.includes('privacy') }, item('privacy', t('Gesichter unkenntlich machen …', 'Blur faces …'))
        ] },
        { label: t('Ansicht', 'View'), submenu: [{ label: t('Sprache', 'Language'), submenu: [language('de', 'Deutsch'), language('en', 'English')] }] },
        { role: 'help', label: t('Hilfe', 'Help'), submenu: [
            item('ffmpeg', 'ffmpeg …'), item('usage', t('Nutzungsdaten …', 'Usage data …')), ...mac ? [] : [line, { label: t('Über Incyclist Video Studio', 'About Incyclist Video Studio'), click: () => app.showAboutPanel() }]
        ] }
    ]))
}
