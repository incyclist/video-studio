/** The same colours and limits as in Incyclist */
export const GRADIENTS = [
    { from: -Infinity, color: '#d3d3d3' },
    { from: -0.5, color: '#7f7f7f' },
    { from: 1, color: '#338cff' },
    { from: 2, color: '#59bf59' },
    { from: 3, color: '#ffcc3f' },
    { from: 5, color: '#ff5733' },
    { from: 7.5, color: '#ff330c' },
    { from: 10, color: '#900c3f' }
]
export const gradientColor = (percent: number) => GRADIENTS.findLast(g => percent >= g.from)!.color

/** for the drawings, the same values as in style.css */
export const COLORS = {
    app: '#121417', panel: '#1b1e23', line: '#343a43', selected: '#3a4250', text: '#eceff3', muted: '#a9b2bd', focus: '#8cc8ff',
    accent: '#f28c0f', onAccent: '#1b1204', good: '#5bc98a',
    video: '#2b74bf', recording: '#647180', cut: '#8e98a3', speed: '#c3cdd8', position: '#ffffff', ride: '#3d4854'
}
