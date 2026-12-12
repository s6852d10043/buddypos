# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v54.0.0/ before writing any code.

# UI/UX Design Rules (First-Time User Friendly)

Always design every screen, modal, form, and component from the perspective of a **first-time non-tech Thai shop owner** using the app for the very first time:

1. **Label every field & section clearly:** Never show bare text inputs or bare groups without clear Thai labels explaining what each box is (e.g., clearly distinguish **ชื่อกลุ่มตัวเลือก** vs **ตัวเลือกย่อย** vs **ราคาบวกเพิ่ม**).
2. **Make every action obvious (no cryptic icons):** Pair icons with short, plain Thai text labels whenever an action could be misunderstood (e.g., `⊗ เอาออก`, `ลบกลุ่ม`, `แก้ไข`, `เลือกเมนูที่ใช้`).
3. **Prevent accidental taps:** Separate destructive buttons (e.g., delete) from frequent actions (e.g., edit/select), and require typing `delete` for all permanent delete confirmations.
4. **Clear visual hierarchy:** Visually separate parent headers from child items using labels, dividers, numbering, or subtle inset cards so users immediately understand the structure in under 3 seconds.
5. **Responsive on both Mobile & Desktop:** Always verify narrow mobile widths (`< 560px`) as well as desktop — avoid cramped horizontal rows that wrap awkwardly, and disable default browser black focus outlines on web (`outlineStyle: 'none'`).
