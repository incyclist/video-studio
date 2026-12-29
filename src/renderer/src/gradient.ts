/** Flat is neutral, uphill gets brighter violet, downhill brighter teal. Orange is kept for what needs a decision */
export const GRADIENTS = [
    { from: -Infinity, color: '#5fd0be', label: '< −6 %' },
    { from: -6, color: '#2f8479', label: '−6 … −2 %' },
    { from: -2, color: '#4e5862', label: '±2 %' },
    { from: 2, color: '#6a5699', label: '2 … 5 %' },
    { from: 5, color: '#8e72cc', label: '5 … 8 %' },
    { from: 8, color: '#b79deb', label: '8 … 12 %' },
    { from: 12, color: '#e3d6fb', label: '> 12 %' }
]
export const gradientColor = (percent: number) => GRADIENTS.findLast(g => percent >= g.from)!.color

/** for the drawings, the same values as in style.css */
export const COLORS = {
    app: '#121417', panel: '#1b1e23', line: '#343a43', selected: '#3a4250', text: '#eceff3', muted: '#a9b2bd', focus: '#8cc8ff',
    accent: '#f28c0f', onAccent: '#1b1204', good: '#5bc98a',
    video: '#2b74bf', recording: '#647180', cut: '#8e98a3', speed: '#c3cdd8', position: '#ffffff', ride: '#3d4854'
}
