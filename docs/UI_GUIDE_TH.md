# คู่มือสารบัญหน้าจอ UI ของ sykCheck (สำหรับเจ้าของโปรเจกต์)

เอกสารนี้ทำไว้ให้คุณดูได้ทันทีว่า **สิ่งที่เห็นบนหน้าจอแต่ละจุด อยู่ในไฟล์ไหน** โดยไม่ต้องมีพื้นฐานการเขียนโค้ด (เวลาจะสั่ง AI แก้หน้าตาหรือปุ่มไหน สามารถอ้างชื่อไฟล์จากตารางนี้ได้เลยครับ)

---

## 1. แอปนี้มีหน้าต่างทั้งหมด 7 หน้าต่าง

จุดคัดแยกหน้าต่างอยู่ที่ `sykCheck/src/main.tsx` (เลือกเปิดตามค่า `?mode=...` ใน URL) และตั้งค่าขนาดเริ่มต้นของทุกหน้าต่างไว้ที่ `sykCheck/src-tauri/tauri.conf.json`:

| หน้าต่างที่เห็นบนจอ | ชื่อในระบบ (`label`) | ไฟล์ UI หลัก | เปิดนอกเกม PoE 2 ได้ไหม |
| :--- | :--- | :--- | :--- |
| **หน้าต่างหลัก Price Check** | `main` | `sykCheck/src/App.tsx` | เฉพาะตอนอยู่ในเกม PoE 2 |
| **แถบลิ้นชัก Min/Max ด้านซ้าย** (พร้อมปุ่มลูกศร `▶`/`◀`) | `mod_bounds` | `sykCheck/src/components/ModBoundsWindow.tsx` | เปิด/ปิดอัตโนมัติตาม `main` |
| **การ์ดไอเทมลอยด้านซ้าย** (ตอนชี้เมาส์บนรายการสินค้า) | `listing_card` | `sykCheck/src/components/ListingCardWindow.tsx` | แสดงตอนชี้เมาส์ใน `main` |
| **หน้าต่าง Map & Tablet (Stash Regex)** | `map_tablet` | `sykCheck/src/components/MapTabletWindow.tsx` | **ได้** (ลากได้ + จำตำแหน่ง) |
| **หน้าต่างตั้งค่า Settings** | `settings` | `sykCheck/src/components/SettingsWindow.tsx` | **ได้** (ลากได้ + เปิดกลางจอ) |
| **กล่องแจ้งเตือนสถานะกลางล่างจอ** | `toast` | `sykCheck/src/components/ToastWindow.tsx` | แสดงอัตโนมัติ (คลิกทะลุได้) |
| **วงแหวนไฮไลต์ตำแหน่งไอเทมในเกม** | `highlight` | `sykCheck/src/main.tsx` (`ItemHighlightOverlay`) | แสดงตอนกด `Ctrl+D` (คลิกทะลุได้) |

---

## 2. โครงสร้างหน้าต่าง Price Check (`App.tsx`) จากบนลงล่าง

```text
┌───────────────────────────────────────────────────────┐
│ 1. แถบหัวด้านบน (OverlayHeader.tsx)                    │
│    ◆ sykCheck | ชื่อลีก | ▲ Item | ⚙ | ×              │
├───────────────────────────────────────────────────────┤
│ 2. แบนเนอร์แจ้งเตือน (อยู่ใน App.tsx)                  │
│    อัปเดตเวอร์ชันใหม่ / Cooldown 429 / Sync Error      │
├───────────────────────────────────────────────────────┤
│ 3. ส่วนข้อมูลไอเทม (FilterPanel.tsx → ItemSummary.tsx) │
│    - กรอบชื่อไอเทมแบบ 3 ชิ้นตามในเกม PoE 2             │
│    - Rarity | iLvl | Sockets | Quality                │
│    - Weapon DPS (pDPS/eDPS/@20%Q) หรือ Armour/EV/ES   │
├───────────────────────────────────────────────────────┤
│ 4. รายการ Mod (FilterPanel.tsx → ModList.tsx)         │
│    - หัวแถบ: TIERING | All/None | 90% | 80% | Any     │
│    - กลุ่มบน: Implicit / Augment(Rune) / Grants Skill │
│    - กลุ่ม Pseudo (ขึ้นมาก่อน Prefix/Suffix)          │
│    - กลุ่มหลัก: Prefix / Suffix / Unique Explicit     │
│      (Mageblood Legacy & Rite of Passage Spirit       │
│       เป็น dropdown ไร้กรอบคลิกเปลี่ยนได้ตรงนี้)       │
│    - แถวสถานะ: Corrupted / Fractured / Sanctified     │
│      (โชว์เฉพาะสถานะที่ไอเทมชิ้นนั้นมีจริง)             │
│    - ปุ่มดู Hidden Local Mods & Open P / Open S       │
│   ◄── [หน้าต่างลิ้นชัก Min/Max ด้านซ้าย: ModBoundsWindow.tsx]
├───────────────────────────────────────────────────────┤
│ 5. ราคาตลาด & ตารางสินค้า (ListingTable.tsx)           │
│    - แถบ Est. ราคาประเมิน + เรท poe.ninja + ปุ่ม Copy │
│    - จำนวนผลลัพธ์ | 1/Seller | ลิงก์ Trade | ปุ่ม ↻    │
│    - 3 ช่องเลือก: Currency | Trade Status | Listed    │
│    - ตารางรายการสินค้า (กดหัวตารางเพื่อเรียงได้)        │
│    - ปุ่ม Load More +10                               │
├───────────────────────────────────────────────────────┤
│ 6. แถบสถานะล่างสุด (Footer ใน App.tsx)                 │
│    PoE2/Idle | โควตา API (เช่น 2/28) | ข้อความสถานะ    │
└───────────────────────────────────────────────────────┘
```

---

## 3. หน้าต่างตั้งค่า Settings (`SettingsWindow.tsx` → `SettingsDrawer.tsx`)

แท็บทั้ง 6 แท็บด้านบนของหน้า Settings:

| ชื่อแท็บ | หน้าที่ | ไฟล์ที่คุม |
| :--- | :--- | :--- |
| **Hotkeys** | ตั้งปุ่มลัด Price Check / Settings / Map & Tablet | `SettingsDrawer.tsx` + `settings/HotkeyInput.tsx` |
| **Chat** | ตั้งคีย์ลัดคำสั่งแชทในเกม (เช่น `/hideout`) | `SettingsDrawer.tsx` |
| **General** | ขนาดตัวอักษร (Zoom), เลือกลีก, ล็อกกับเกม, คืนค่า Clipboard | `SettingsDrawer.tsx` |
| **Price Check** | ค่า Default Min Roll %, Default Status, Default Currency, ตั้งค่า Gem | `settings/PriceCheckSettingsTab.tsx` |
| **Debug** | เช็ก Hook / Rate Limit / ปุ่ม Resync / ทดสอบแปะข้อความไอเทม | `settings/DiagnosticsTab.tsx` |
| **About** | เวอร์ชันปัจจุบันและปุ่มกดเช็ก/ติดตั้งอัปเดต | `SettingsDrawer.tsx` |

---

## 4. แผนที่ไฟล์สีและขนาด (CSS)

ไฟล์หลัก `sykCheck/src/App.css` ทำหน้าที่เป็นสารบัญนำเข้าไฟล์สไตล์ย่อย 8 ไฟล์ใน `sykCheck/src/styles/` ตามลำดับ:

| ไฟล์ CSS | คุมหน้าตาส่วนไหน |
| :--- | :--- |
| `base-and-header.css` | ฟอนต์ PoE, สีหลัก, กรอบชื่อไอเทม 3 ชิ้น, แถบ DPS |
| `filters-and-mods.css` | สไตล์ตัวกรองพื้นฐานและปุ่มชิป |
| `listings.css` | ตารางรายการสินค้า, ปุ่มเรียงลำดับ, กล่องแจ้งเตือน Error/Retry |
| `map-tablet-and-marker.css` | หน้าต่าง Map & Tablet Regex และวงแหวนไฮไลต์ไอเทม |
| `settings.css` | หน้าต่าง Settings และแท็บด้านบน |
| `price-check-redesign.css` | แถบหัวกะทัดรัด, แบนเนอร์อัปเดต, แถบ Footer |
| `toast-and-compact-overrides.css` | กล่องแจ้งเตือน Toast กลางล่างจอ และการปรับระยะขอบ |
| `poe-eval-card.css` | การ์ด Price Check หลัก, แถว Mod จัดกลาง, dropdown ไร้กรอบ และลิ้นชัก `Min / Max` ด้านซ้าย |

---

## 5. ไฟล์สมองหลังบ้าน (ไม่เกี่ยวกับหน้าตา แต่คุมข้อมูล)

- `sykCheck/src/hooks/usePriceCheck.ts` — ศูนย์กลางสถานะของ Price Check (รับข้อความไอเทม, สั่งค้นหา, เชื่อมกับหน้าต่าง `Min / Max`)
- `sykCheck/src/parser/itemParser.ts` — แปลข้อความ `Ctrl+Alt+C` / `Ctrl+C` เป็นรายการ Mod (รวม Mageblood และ Rite of Passage)
- `sykCheck/src/services/tradeData.ts` — ซิงก์และแคชข้อมูล League / Stat / Icon จาก GGG API
- `sykCheck/src/services/tradeQuery.ts` — สร้างคำค้นหาส่ง Trade API และแปลงผลลัพธ์เป็นรายการราคา
- `sykCheck/src-tauri/src/overlay.rs` และ `lib.rs` — คุมการเปิด-ปิด, การลาก, ตำแหน่งหน้าต่างทุกบาน และการจำตำแหน่ง `Map & Tablet`
