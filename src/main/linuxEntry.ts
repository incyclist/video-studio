import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

/** name of the entry and of the icon. The desktop finds the entry of a window by this name, see `desktopName` in package.json */
const NAME = 'incyclist-video-studio'

const text = (s: string) => s.replaceAll('\\', String.raw`\\`)
/** an argument of Exec is quoted first, then escaped like every other text; % starts a field code */
const quoted = (s: string) => s.replaceAll(/(["`$\\])/g, String.raw`\$1`)
const argument = (s: string) => text(`"${quoted(s)}"`).replaceAll('%', '%%')

export const desktopEntry = (appImage: string, icon: string) => `[Desktop Entry]
Type=Application
Name=Incyclist Video Studio
Comment=Create video routes for Incyclist
Comment[de]=Videostrecken für Incyclist erstellen
Exec=${argument(appImage)}
TryExec=${text(appImage)}
Icon=${text(icon)}
Terminal=false
StartupWMClass=${NAME}
Categories=AudioVideo;
`

const update = async (file: string, content: Buffer) => {
    const old = await readFile(file).catch(() => undefined)
    if (old?.equals(content)) return
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, content)
}

/**
 * An AppImage is not installed, so the desktop does not know the app: no icon in the dock, no entry in the menu, and it cannot
 * be pinned. The app therefore registers itself for the user, and corrects the entry after the file was moved or updated.
 * With TryExec the desktop hides the entry when the AppImage has been deleted.
 */
export const registerAppImage = async (appImage: string, icon: Buffer, dataHome: string) => {
    const iconFile = path.join(dataHome, 'icons', 'hicolor', '512x512', 'apps', `${NAME}.png`)
    await update(iconFile, icon)
    await update(path.join(dataHome, 'applications', `${NAME}.desktop`), Buffer.from(desktopEntry(appImage, iconFile)))
}
