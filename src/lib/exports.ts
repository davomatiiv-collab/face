import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { AttendanceRecordItem, ReportSummaryRow } from '../types/api.ts';
import { formatMinutesShort, formatTashkentTime } from './attendance-math.ts';

function statusLabelUz(status: string): string {
  switch (status) {
    case 'present':
      return 'O‘z vaqtida';
    case 'late':
      return 'Kechikkan';
    case 'absent':
      return 'Kelmagan';
    case 'excused':
      return 'Sababli';
    case 'day_off':
      return 'Dam olish';
    default:
      return status;
  }
}

export function exportReportToExcel(params: {
  startDate: string;
  endDate: string;
  summary: ReportSummaryRow[];
  detailed: AttendanceRecordItem[];
}) {
  const wb = XLSX.utils.book_new();

  const summaryRows = params.summary.map((row, idx) => ({
    '#': idx + 1,
    'Kod': row.employeeCode,
    'Xodim': row.fullName,
    'Lavozim': row.position,
    'Bo‘lim': row.departmentName,
    'Grafik': row.scheduleName,
    'Ish kunlari': row.totalWorkDays,
    'Kelgan kunlar': row.presentDays,
    'Kelmagan kunlar': row.absentDays,
    'Kechikishlar soni': row.lateCount,
    'Kechikish (daq)': row.totalLateMinutes,
    'Erta ketish (daq)': row.totalEarlyLeaveMinutes,
    'Ishlagan soat': formatMinutesShort(row.totalWorkedMinutes),
    'Ortiqcha ish (soat)': formatMinutesShort(row.totalOvertimeMinutes),
    'Davomat (%)': `${row.attendanceRate}%`,
  }));

  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Umumiy hisobot');

  const detailRows = params.detailed.map((r, idx) => ({
    '#': idx + 1,
    'Sana': r.workDate,
    'Xodim': `${r.firstName} ${r.lastName}`,
    'Bo‘lim': r.departmentName ?? 'Bo‘limsiz',
    'Kirish': formatTashkentTime(r.checkInAt),
    'Chiqish': formatTashkentTime(r.checkOutAt),
    'Ishlagan': formatMinutesShort(r.workedMinutes),
    'Kechikish (daq)': r.lateMinutes,
    'Erta ketish (daq)': r.earlyLeaveMinutes,
    'Ortiqcha (daq)': r.overtimeMinutes,
    'Holat': statusLabelUz(r.status),
    'Manba': r.source === 'face_id' ? 'Face ID' : 'Qo‘lda',
    'Izoh': r.manualNote ?? '',
  }));

  const detailSheet = XLSX.utils.json_to_sheet(detailRows);
  XLSX.utils.book_append_sheet(wb, detailSheet, 'Kunlik tafsilotlar');

  XLSX.writeFile(wb, `face-id-hisobot-${params.startDate}_${params.endDate}.xlsx`);
}

export function exportReportToPdf(params: {
  startDate: string;
  endDate: string;
  summary: ReportSummaryRow[];
}) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });

  doc.setFillColor(11, 18, 32);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 64, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text('FACE ID OFFICE — Davomat Hisoboti', 36, 30);

  doc.setFontSize(10);
  doc.setTextColor(186, 204, 232);
  doc.text(`Davr: ${params.startDate} — ${params.endDate}  |  Vaqt mintaqasi: Asia/Tashkent (UTC+5)`, 36, 48);

  const head = [
    [
      '#',
      'Xodim',
      'Bo\'lim',
      'Ish kuni',
      'Kelgan',
      'Kelmagan',
      'Kechikish',
      'Ishlagan (soat)',
      'Ortiqcha (soat)',
      'Davomat %',
    ],
  ];

  const body = params.summary.map((row, idx) => [
    String(idx + 1),
    row.fullName,
    row.departmentName,
    String(row.totalWorkDays),
    String(row.presentDays),
    String(row.absentDays),
    `${row.lateCount} (${row.totalLateMinutes} daq)`,
    formatMinutesShort(row.totalWorkedMinutes),
    formatMinutesShort(row.totalOvertimeMinutes),
    `${row.attendanceRate}%`,
  ]);

  autoTable(doc, {
    startY: 82,
    head,
    body,
    styles: {
      fontSize: 9,
      cellPadding: 6,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 36, right: 36 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Yaratilgan sana: ${new Date().toLocaleString('uz-UZ')}  |  Jami xodimlar: ${params.summary.length}`,
    36,
    finalY + 24,
  );

  doc.save(`face-id-hisobot-${params.startDate}_${params.endDate}.pdf`);
}
