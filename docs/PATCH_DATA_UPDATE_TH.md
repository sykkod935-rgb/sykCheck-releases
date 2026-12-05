# คู่มืออัปเดตฐานข้อมูลไอเทมเมื่อ Path of Exile 2 ออกแพตช์ใหม่

ระบบของ **sykCheck** แบ่งข้อมูลออกเป็น **2 ส่วน** เพื่อให้รองรับแพตช์ใหม่ของเกม PoE 2 ได้ทันทีโดย **ไม่ต้องสร้างไฟล์ติดตั้ง `.exe` ใหม่ทุกครั้ง**

---

## 1. ส่วนที่อัปเดตอัตโนมัติอยู่แล้ว (ไม่ต้องทำอะไรเลย)

ทุกครั้งที่เปิดแอป (หรือกด **Force Resync Metadata** ใน `Settings → Debug`) แอปจะดึงข้อมูลล่าสุดจากเซิร์ฟเวอร์จริงให้เองอัตโนมัติ:
- **ลีกใหม่ (Leagues)** — ดึงจาก GGG Trade2 API
- **ไอเทมใหม่ / Base Type ใหม่ / Unique ใหม่** — ดึงจาก GGG Trade2 API (`/api/trade2/data/items`)
- **Mod / Stat ใหม่ทั้งหมด** (รวมถึง Azmeri Spirit หรือ Mod แพตช์ใหม่) — ดึงจาก GGG Trade2 API (`/api/trade2/data/stats`)
- **ไอคอนและชื่อ Currency / Rune / Soul Core / Essence ใหม่** — ดึงจาก GGG Trade2 API (`/api/trade2/data/static`)
- **ราคาตลาดกลาง** — ดึงจาก `poe.ninja` ทุก 30 นาที

---

## 2. ส่วนที่อัปเดตผ่านไฟล์ `poe2-patch-data.json` (Patch Data Pack)

ข้อมูลบางอย่างไม่ได้มาจาก GGG Trade2 API โดยตรง แต่ถูกเก็บไว้ในแอป ได้แก่:
1. **Waystone Regex Mods** (รายการ Mod สำหรับสร้าง Regex ค้นหา Map ใน Stash)
2. **Tablet Regex Mods** (รายการ Mod สำหรับสร้าง Regex ค้นหา Tablet ใน Stash)
3. **Bulk Currency Tags สำรอง** (กรณีมี Currency ใหม่ที่อยากให้รองรับการเช็กราคาแบบ Bulk ทันที)
4. **Mageblood Legacy Variants เพิ่มเติม** (กรณีแพตช์ใหม่เพิ่ม Legacy ของขวดยาชนิดใหม่)

แอป **sykCheck** จะเช็กไฟล์นี้ให้อัตโนมัติทุก 24 ชั่วโมง (และทุกครั้งที่กด **Force Resync Metadata**) จากลิงก์ฟรีบน GitHub ของคุณเอง:
```text
https://raw.githubusercontent.com/sykkod935-rgb/sykCheck-releases/main/poe2-patch-data.json
```

> **ปลอดภัย 100% เมื่อออฟไลน์:** หากยังไม่ได้อัปโหลดไฟล์นี้บน GitHub หรือไม่มีอินเทอร์เน็ต แอปจะใช้ฐานข้อมูลที่ติดมากับตัวโปรแกรมตามปกติ ไม่มี Error ขึ้นกวนใจ

---

## 3. วิธีอัปเดตไฟล์เมื่อเกมออกแพตช์ใหม่ (ทำบนเว็บ GitHub ได้เลย ไม่ต้องเขียนโค้ด)

1. เปิดเว็บ GitHub ไปที่ repo สาธารณะของคุณ:  
   `https://github.com/sykkod935-rgb/sykCheck-releases`
2. **ครั้งแรก:** กดปุ่ม **Add file → Create new file** (หรือ Upload files) ตั้งชื่อไฟล์ว่า **`poe2-patch-data.json`** ที่หน้าหลักของ branch `main` แล้วก๊อปปี้เนื้อหาจากไฟล์ต้นแบบ [poe2-patch-data.template.json](poe2-patch-data.template.json) ไปวาง
3. **เมื่อมีแพตช์ใหม่:** กดเปิดไฟล์ `poe2-patch-data.json` บน GitHub → กดรูปดินสอ (**Edit this file**) → อัปเดตเฉพาะหัวข้อที่มีของใหม่ → กด **Commit changes**
4. **วิธีทดสอบทันทีในแอป:**
   - เปิด `sykCheck` → เปิด **Settings** → แท็บ **Debug**
   - กดปุ่ม **Force Resync Metadata**
   - ดูบรรทัด **`Patch Data Pack:`** — ถ้าขึ้นเป็นเลขเวอร์ชันและวันที่ (เช่น `v0.3.0 (2026-12-03)`) แปลว่าโหลดสำเร็จเรียบร้อยแล้ว!

---

## 4. ตัวอย่างการใส่ข้อมูลใน `poe2-patch-data.json`

ทุกหัวข้อยกเว้น `"schemaVersion": 1` **ใส่เฉพาะส่วนที่ต้องการเพิ่มหรือแก้ได้** (ไม่จำเป็นต้องใส่ครบทุกหัวข้อ):

```json
{
  "schemaVersion": 1,
  "patchVersion": "0.3.0",
  "updatedAt": "2026-12-10",
  "notes": "เพิ่ม Waystone mod และ Currency ใหม่ของแพตช์ 0.3.0",
  "waystone": {
    "extraTokens": [
      {
        "id": 9001,
        "regex": "chaos d",
        "rawText": "Monsters deal #% extra Chaos Damage",
        "options": { "prefix": true }
      }
    ]
  },
  "tablet": {
    "extraTokens": [
      {
        "id": 9002,
        "regex": "extra br",
        "rawText": "Area contains an additional Breach",
        "options": { "prefix": true, "tags": ["breach"] }
      }
    ]
  },
  "bulkTags": {
    "greater divine orb": "greater-divine-orb"
  },
  "magebloodLegacies": [
    {
      "statId": "explicit.stat_264262054|15",
      "label": "Legacy of Corundum"
    }
  ]
}
```

### คำอธิบายสั้นๆ ของแต่ละหัวข้อ
- **`waystone.extraTokens`**: ใช้สำหรับ **เพิ่ม** Mod ใหม่เข้าไปต่อท้ายของเดิม (ถ้าต้องการ **แทนที่ทั้งหมด** ให้ใช้ `"tokens": [...]` แทน)
- **`tablet.extraTokens`**: ใช้สำหรับ **เพิ่ม** Mod ของ Tablet ใหม่เข้าไปต่อท้ายของเดิม (`tags` ใส่ได้คือ `"default"`, `"breach"`, `"delirium"`, `"ritual"`, `"expedition"`, `"abyss"`, `"incursion"`, `"map_boss"`)
- **`bulkTags`**: จับคู่ `"ชื่อไอเทมตัวพิมพ์เล็ก": "trade-tag"` สำหรับ Currency ใหม่
- **`magebloodLegacies`**: เพิ่มรายการ Legacy ใหม่สำหรับ Mageblood (ของเดิม 14 อันจะยังอยู่ครบ)
