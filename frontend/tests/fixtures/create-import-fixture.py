"""Generate a small authored workbook for the isolated browser import regression."""
from io import BytesIO
import sys
from openpyxl import Workbook

topic, document = sys.argv[1:3]
book = Workbook()
sheet = book.active
sheet.title = 'CAU_HOI'
sheet.append(['Ma_chu_de', 'Noi_dung_cau_hoi', 'Dap_an_A', 'Dap_an_B', 'Dap_an_C',
              'Dap_an_D', 'Dap_an_dung', 'Do_kho', 'Giai_thich', 'Diem', 'Ma_tai_lieu', 'Trang_PDF'])
rows = [[topic, f'Câu Excel giao diện {i}', 'Lựa chọn đúng', 'Hai', 'Ba', 'Bốn', 'A',
         'medium', 'Giải thích từ PDF fixture', 1, document, 1] for i in range(3)]
for row in rows + [rows[0], ['UNKNOWN', 'Chủ đề không tồn tại', 'Một', 'Hai', 'Ba', 'Bốn',
                           'A', 'medium', 'Giải thích', 1, document, 1]]:
    sheet.append(row)
output = BytesIO()
book.save(output)
sys.stdout.buffer.write(output.getvalue())
