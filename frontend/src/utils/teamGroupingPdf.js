import { jsPDF } from 'jspdf'
import jarvisLogoUrl from '../assets/jarvis-logo.jpg'

function fitText(doc, text, maxWidth) {
  const s = String(text || '')
  if (doc.getTextWidth(s) <= maxWidth) return s
  let lo = 0
  let hi = s.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (doc.getTextWidth(`${s.slice(0, mid)}…`) <= maxWidth) lo = mid
    else hi = mid - 1
  }
  return `${s.slice(0, Math.max(1, lo))}…`
}

function loadImageAsJpegDataUrl(src) {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined') {
      resolve(null)
      return
    }
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth || img.width || 128
        canvas.height = img.naturalHeight || img.height || 128
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.9))
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}

// Generates a compact, 100% vector (Ctrl+F searchable) A4 PDF with 12 team cards per page (2 cols x 6 rows).
// Passwords are intentionally excluded so the PDF is safe to publish to participants.
export async function exportTeamGroupingPdf(teams) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const logoDataUrl = await loadImageAsJpegDataUrl(jarvisLogoUrl)
  const marginX = 10
  const startY = 22
  const colW = 92
  const colGap = 6
  const rowH = 41.5
  const rowGap = 3
  const perPage = 12
  const totalPages = Math.max(1, Math.ceil(teams.length / perPage))
  const dateLabel = new Date().toLocaleDateString()

  for (let page = 0; page < totalPages; page++) {
    if (page > 0) doc.addPage()

    // Jarvis 5.0 header with logo
    const textX = logoDataUrl ? marginX + 13.5 : marginX
    if (logoDataUrl) {
      doc.addImage(logoDataUrl, 'JPEG', marginX, 7, 11, 11)
    }

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7.2)
    doc.setTextColor(180, 83, 9)
    doc.text('TEAM GROUPING ROSTER · PARTICIPANT SHEET', textX, 10.5)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(13)
    doc.setTextColor(17, 24, 39)
    doc.text('JARVIS 5.0', textX, 16.5)

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8.2)
    doc.setTextColor(95, 102, 115)
    doc.text(
      `Captcha Cracking · ${teams.length} teams · ${dateLabel} · Page ${page + 1} of ${totalPages}`,
      210 - marginX,
      16.2,
      { align: 'right' },
    )

    doc.setDrawColor(220, 224, 232)
    doc.line(marginX, 19.2, 210 - marginX, 19.2)

    const slice = teams.slice(page * perPage, (page + 1) * perPage)
    slice.forEach((team, idx) => {
      const col = idx % 2
      const row = Math.floor(idx / 2)
      const x = marginX + col * (colW + colGap)
      const y = startY + row * (rowH + rowGap)

      // Card outline & header strip
      doc.setDrawColor(205, 210, 220)
      doc.setFillColor(244, 246, 250)
      doc.rect(x, y, colW, 8.5, 'F')
      doc.roundedRect(x, y, colW, rowH, 1.5, 1.5, 'S')
      doc.line(x, y + 8.5, x + colW, y + 8.5)

      // Team Name (left) + Team ID & member count (right)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(9)
      doc.setTextColor(18, 20, 26)
      doc.text(fitText(doc, team.name, 52), x + 3, y + 5.7)

      doc.setFont('courier', 'bold')
      doc.setFontSize(8)
      doc.setTextColor(55, 65, 81)
      const countText = `${team.team_code} · ${team.members.length}`
      doc.text(countText, x + colW - 3, y + 5.7, { align: 'right' })

      // Member lines: "1. Full Name (Student ID)"
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8.2)
      doc.setTextColor(35, 40, 48)
      const members = team.members || []
      if (!members.length) {
        doc.setTextColor(130, 136, 148)
        doc.text('No members assigned', x + 3, y + 14)
      } else {
        const maxLines = 6
        const shown = members.length > maxLines ? members.slice(0, maxLines - 1) : members
        shown.forEach((m, mIdx) => {
          const line = `${mIdx + 1}. ${m.name} (${m.student_id})`
          doc.text(fitText(doc, line, colW - 6), x + 3, y + 13.8 + mIdx * 4.6)
        })
        if (members.length > maxLines) {
          doc.setTextColor(100, 106, 118)
          doc.text(`+${members.length - (maxLines - 1)} more member(s)`, x + 3, y + 13.8 + (maxLines - 1) * 4.6)
        }
      }
    })
  }

  doc.save('captcha-team-grouping.pdf')
}
