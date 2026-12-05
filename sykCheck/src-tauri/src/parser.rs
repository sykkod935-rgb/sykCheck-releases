use crate::models::{
    CalculatedDefenses, DefenseCalcDetail, GroupedModifiers, ParsedModEntry, RustItemAnalysis,
};

/// Official Path of Exile 2 Net Defense formula:
/// `Total = floor((Base + Flat_Local) * (1 + (%Local_Defense + %Rune_Defense) / 100) * (1 + Quality / 100))`
pub fn calculate_poe2_defense(
    base: f64,
    flat_local: f64,
    pct_local: f64,
    pct_rune: f64,
    quality: f64,
) -> u32 {
    let total = (base + flat_local)
        * (1.0 + (pct_local + pct_rune) / 100.0)
        * (1.0 + quality / 100.0);
    if total.is_finite() && total > 0.0 {
        total.floor() as u32
    } else {
        0
    }
}

fn strip_unscalable_suffix(line: &str) -> String {
    let mut s = line.to_string();
    loop {
        let lower = s.to_ascii_lowercase();
        let Some(pos) = lower.find("unscalable value") else {
            break;
        };
        let mut start = pos;
        let bytes = s.as_bytes();
        // Walk back over whitespace and optional dash separator ('-', '–', '—')
        while start > 0 && bytes[start - 1].is_ascii_whitespace() {
            start -= 1;
        }
        if let Some((idx, ch)) = s[..start].char_indices().next_back()
            && matches!(ch, '-' | '–' | '—')
        {
            start = idx;
            while start > 0 && s.as_bytes()[start - 1].is_ascii_whitespace() {
                start -= 1;
            }
        }
        let end = pos + "unscalable value".len();
        s.replace_range(start..end, " ");
    }
    s
}

fn strip_roll_ranges(line: &str) -> String {
    let cleaned_unscalable = strip_unscalable_suffix(line);
    let mut out = String::with_capacity(cleaned_unscalable.len());
    let chars: Vec<char> = cleaned_unscalable.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '(' {
            // Check if parenthesized segment is strictly a numeric roll range like (92-100), (92–100), (10-20%), or (15)
            if let Some(rel_end) = chars[i + 1..].iter().position(|&c| c == ')') {
                let inner: String = chars[i + 1..i + 1 + rel_end].iter().collect();
                let trimmed = inner.trim();
                let is_numeric_range = !trimmed.is_empty()
                    && trimmed.chars().all(|c| {
                        c.is_ascii_digit() || matches!(c, '.' | '-' | '–' | '—' | '+' | '%' | ' ')
                    })
                    && trimmed.chars().any(|c| c.is_ascii_digit());
                if is_numeric_range {
                    i += rel_end + 2;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn strip_mod_tags(line: &str) -> String {
    let mut s = line.to_string();
    for tag in [
        "(implicit)",
        "(enchant)",
        "(rune)",
        "(fractured)",
        "(desecrated)",
        "(crafted)",
        "(augmented)",
        "(bonded)",
        "(unscalable)",
        "(mutated)",
        "(sanctified)",
        "(corrupted)",
        "(soul core)",
        "(talisman)",
    ] {
        // Case-insensitive removal
        loop {
            let lower = s.to_ascii_lowercase();
            if let Some(pos) = lower.find(tag) {
                s.replace_range(pos..pos + tag.len(), " ");
            } else {
                break;
            }
        }
    }
    strip_roll_ranges(&s)
}

fn parse_first_number(text: &str) -> Option<f64> {
    let cleaned = strip_roll_ranges(text);
    let mut num = String::new();
    let mut started = false;
    for ch in cleaned.chars() {
        if ch.is_ascii_digit() || (ch == '.' && started) {
            num.push(ch);
            started = true;
        } else if started {
            break;
        }
    }
    if num.is_empty() {
        None
    } else {
        num.parse::<f64>().ok()
    }
}

fn parse_signed_first_number(text: &str) -> Option<f64> {
    let cleaned = strip_roll_ranges(text);
    let chars: Vec<char> = cleaned.chars().collect();
    for i in 0..chars.len() {
        if chars[i].is_ascii_digit() {
            let mut start = i;
            if i > 0 && (chars[i - 1] == '-' || chars[i - 1] == '+') {
                start = i - 1;
            }
            let mut end = i + 1;
            while end < chars.len() && (chars[end].is_ascii_digit() || chars[end] == '.') {
                end += 1;
            }
            let slice: String = chars[start..end].iter().collect();
            return slice.parse::<f64>().ok();
        }
    }
    None
}

#[derive(Default)]
struct HeaderMeta<'a> {
    affix: Option<&'static str>,
    affix_name: Option<&'a str>,
    tier: Option<u32>,
    mod_type: Option<&'static str>,
}

fn parse_mod_header(line: &str) -> Option<HeaderMeta<'_>> {
    if !line.starts_with('{') || !line.ends_with('}') {
        return None;
    }
    let head = line.split(['—', '–']).next().unwrap_or(line);
    let head_lower = head.to_ascii_lowercase();
    let lower = line.to_ascii_lowercase();
    let mut meta = HeaderMeta::default();

    if head_lower.contains("prefix") {
        meta.affix = Some("prefix");
    } else if head_lower.contains("suffix") {
        meta.affix = Some("suffix");
    }

    if let Some(pos) = lower.find("tier:") {
        meta.tier = parse_first_number(&line[pos + 5..]).map(|v| v as u32);
    }

    if let Some(first_q) = line.find('"')
        && let Some(rel_end) = line[first_q + 1..].find('"')
    {
        meta.affix_name = Some(&line[first_q + 1..first_q + 1 + rel_end]);
    }

    if head_lower.contains("implicit") {
        meta.mod_type = Some("implicit");
    } else if head_lower.contains("enchant") {
        meta.mod_type = Some("enchant");
    } else if head_lower.contains("rune") {
        meta.mod_type = Some("rune");
    } else if head_lower.contains("fractured") {
        meta.mod_type = Some("fractured");
    } else if head_lower.contains("desecrated") {
        meta.mod_type = Some("desecrated");
    } else if head_lower.contains("crafted") {
        meta.mod_type = Some("crafted");
    }

    Some(meta)
}

fn is_property_line(line: &str) -> bool {
    let lower = line.to_ascii_lowercase();
    if line.is_empty()
        || (line.starts_with('{') && line.ends_with('}'))
        || (line.starts_with('(') && line.ends_with(')'))
    {
        return true;
    }
    if matches!(
        lower.as_str(),
        "corrupted" | "unidentified" | "mirrored" | "split" | "sanctified"
    ) {
        return true;
    }
    const PREFIXES: &[&str] = &[
        "item class:",
        "rarity:",
        "quality:",
        "quality (",
        "item level:",
        "sockets:",
        "stack size:",
        "level:",
        "requires:",
        "requirements:",
        "armour:",
        "evasion rating:",
        "energy shield:",
        "runic ward:",
        "block chance:",
        "spirit:",
        "physical damage:",
        "elemental damage:",
        "fire damage:",
        "cold damage:",
        "lightning damage:",
        "chaos damage:",
        "critical hit chance:",
        "attacks per second:",
        "weapon range:",
        "reload time:",
        "charm slots:",
        "mana cost:",
        "cast time:",
        "limited to:",
        "radius:",
        "waystone tier:",
        "revives available:",
        "item rarity:",
        "monster pack size:",
        "waystone drop chance:",
        "monster rarity:",
        "monster effectiveness:",
        "area level:",
        "charges:",
        "consumes ",
        "str:",
        "dex:",
        "int:",
        "strength:",
        "dexterity:",
        "intelligence:",
        "currently has ",
        "lasts ",
        "recovers ",
        "used when ",
        "place into ",
        "right click",
        "left click",
        "shift click",
        "cannot be used",
        "can be used ",
        "travel to ",
        "socket into ",
        "insert into ",
        "waystones can ",
        "tablets can ",
        "used automatically ",
        "drag onto ",
        "hold ",
        "press ",
        "combine ",
        "note:",
        "forged by ",
    ];
    PREFIXES.iter().any(|p| lower.starts_with(p))
}

#[derive(Default)]
struct DefenseAccum {
    flat_local: f64,
    flat_rune: f64,
    pct_local: f64,
    pct_rune: f64,
}

/// Checks if a modifier text is a local armour/evasion/ES modifier (flat or % increased).
fn accumulate_local_defense(
    clean_text: &str,
    is_rune: bool,
    armour: &mut DefenseAccum,
    evasion: &mut DefenseAccum,
    es: &mut DefenseAccum,
) {
    let lower = clean_text.to_ascii_lowercase();
    // Ignore global / conditional / non-local mods
    if lower.contains("global")
        || lower.contains("while ")
        || lower.contains("during ")
        || lower.contains("per ")
        || lower.contains("from equipped")
        || lower.contains("recharge")
        || lower.contains("recovery")
        || lower.contains("penetration")
        || lower.contains("break")
        || lower.contains("enemies")
        || lower.contains("allies")
        || lower.contains("minion")
        || lower.contains("if you")
        || lower.contains("when ")
    {
        return;
    }

    let Some(val) = parse_signed_first_number(clean_text) else {
        return;
    };

    if lower.contains("% increased") {
        let targets_ar = lower.contains("armour");
        let targets_ev = lower.contains("evasion");
        let targets_es = lower.contains("energy shield");

        if is_rune {
            if targets_ar {
                armour.pct_rune += val;
            }
            if targets_ev {
                evasion.pct_rune += val;
            }
            if targets_es {
                es.pct_rune += val;
            }
        } else {
            if targets_ar {
                armour.pct_local += val;
            }
            if targets_ev {
                evasion.pct_local += val;
            }
            if targets_es {
                es.pct_local += val;
            }
        }
    } else if !lower.contains('%') {
        // Local flat defense additions: "+35 to Armour", "+42 to Evasion Rating", "+25 to maximum Energy Shield"
        let add_ar = lower.ends_with("to armour") || lower.contains("to armour and");
        let add_ev = lower.ends_with("to evasion rating")
            || lower.contains("to evasion rating")
            || lower.contains("and evasion rating");
        let add_es = lower.ends_with("to maximum energy shield")
            || lower.contains("to maximum energy shield");

        if is_rune {
            if add_ar {
                armour.flat_rune += val;
            }
            if add_ev {
                evasion.flat_rune += val;
            }
            if add_es {
                es.flat_rune += val;
            }
        } else {
            if add_ar {
                armour.flat_local += val;
            }
            if add_ev {
                evasion.flat_local += val;
            }
            if add_es {
                es.flat_local += val;
            }
        }
    }
}

fn build_defense_detail(
    displayed: u32,
    is_augmented: bool,
    acc: &DefenseAccum,
    quality: f64,
) -> DefenseCalcDetail {
    let mult_pct = 1.0 + (acc.pct_local + acc.pct_rune) / 100.0;
    let mult_qual = 1.0 + quality / 100.0;
    let total_flat = acc.flat_local + acc.flat_rune;

    let base = if !is_augmented
        && total_flat == 0.0
        && acc.pct_local == 0.0
        && acc.pct_rune == 0.0
        && quality == 0.0
    {
        displayed as f64
    } else if mult_pct > 0.0 && mult_qual > 0.0 {
        let derived = ((displayed as f64) / (mult_qual * mult_pct)) - total_flat;
        derived.max(0.0).round()
    } else {
        displayed as f64
    };

    let computed = calculate_poe2_defense(base, total_flat, acc.pct_local, acc.pct_rune, quality);
    // Keep exact PoE2 rounded displayed value if inverse rounding drifted by ±1
    let total = if (computed as i64 - displayed as i64).abs() <= 1 && is_augmented {
        displayed
    } else {
        computed
    };

    let q20_total = if quality < 20.0 {
        Some(calculate_poe2_defense(
            base,
            total_flat,
            acc.pct_local,
            acc.pct_rune,
            20.0,
        ))
    } else {
        None
    };

    let has_rune_def = acc.pct_rune != 0.0 || acc.flat_rune != 0.0;
    let no_rune_total = if has_rune_def {
        Some(calculate_poe2_defense(
            base,
            acc.flat_local,
            acc.pct_local,
            0.0,
            quality,
        ))
    } else {
        None
    };
    let no_rune_q20_total = if has_rune_def && quality < 20.0 {
        Some(calculate_poe2_defense(
            base,
            acc.flat_local,
            acc.pct_local,
            0.0,
            20.0,
        ))
    } else {
        None
    };

    DefenseCalcDetail {
        base,
        flat_local: acc.flat_local,
        flat_rune: acc.flat_rune,
        pct_local: acc.pct_local,
        pct_rune: acc.pct_rune,
        quality,
        displayed,
        total,
        q20_total,
        no_rune_total,
        no_rune_q20_total,
    }
}

/// Parses a Path of Exile 2 item text (Ctrl+Alt+C advanced description or Ctrl+C fallback)
/// into grouped modifiers (`implicit`, `fractured`, `prefix`, `suffix`) and computes exact
/// PoE 2 net defenses (Armour / Evasion / Energy Shield) including Runes and Quality.
pub fn analyze_poe2_item(raw_text: &str) -> RustItemAnalysis {
    let normalized = raw_text.replace("\r\n", "\n");
    let sections: Vec<Vec<&str>> = normalized
        .split("--------")
        .map(|s| s.lines().map(str::trim).filter(|l| !l.is_empty()).collect())
        .filter(|lines: &Vec<&str>| !lines.is_empty())
        .collect();

    if sections.is_empty() {
        return RustItemAnalysis::default();
    }

    let mut quality: f64 = 0.0;
    let mut disp_armour: Option<(u32, bool)> = None;
    let mut disp_evasion: Option<(u32, bool)> = None;
    let mut disp_es: Option<(u32, bool)> = None;

    let mut item_class = String::new();
    let mut is_unique = false;
    for line in &sections[0] {
        if let Some(rest) = line.strip_prefix("Item Class:") {
            item_class = rest.trim().to_ascii_lowercase();
        } else if let Some(rest) = line.strip_prefix("Rarity:") {
            is_unique = rest.trim().eq_ignore_ascii_case("unique");
        }
    }

    let is_armour_slot = matches!(
        item_class.as_str(),
        "body armours" | "boots" | "gloves" | "helmets" | "shields" | "bucklers" | "foci"
    );

    let has_any_advanced_header = sections
        .iter()
        .any(|sec| sec.iter().any(|l| l.starts_with('{') && l.ends_with('}')));

    let mut grouped = GroupedModifiers::default();
    let mut has_fractured = false;

    let mut ar_acc = DefenseAccum::default();
    let mut ev_acc = DefenseAccum::default();
    let mut es_acc = DefenseAccum::default();

    for sec in sections.iter().skip(1) {
        let first = sec[0];
        if first == "Requirements:" || first.starts_with("Requires:") {
            continue;
        }

        let mut section_has_header = false;
        let mut section_has_explicit_tag = false;
        let mut section_has_stats = false;

        for &line in sec {
            let lower = line.to_ascii_lowercase();
            if line.starts_with('{') && line.ends_with('}') {
                section_has_header = true;
            } else if lower.starts_with("quality:") || lower.starts_with("quality (") {
                if let Some(q) = parse_first_number(line) {
                    quality = q;
                }
            } else if lower.starts_with("armour:") {
                if let Some(v) = parse_first_number(line) {
                    disp_armour = Some((v.round() as u32, lower.contains("(augmented)")));
                }
            } else if lower.starts_with("evasion rating:") {
                if let Some(v) = parse_first_number(line) {
                    disp_evasion = Some((v.round() as u32, lower.contains("(augmented)")));
                }
            } else if lower.starts_with("energy shield:") {
                if let Some(v) = parse_first_number(line) {
                    disp_es = Some((v.round() as u32, lower.contains("(augmented)")));
                }
            } else if !is_property_line(line) {
                section_has_stats = true;
                if lower.contains("(implicit)")
                    || lower.contains("(enchant)")
                    || lower.contains("(rune)")
                    || lower.contains("(fractured)")
                    || lower.contains("(desecrated)")
                    || lower.contains("(crafted)")
                    || lower.contains("(mutated)")
                    || lower.contains("(sanctified)")
                    || lower.contains("(corrupted)")
                    || lower.starts_with("grants skill:")
                {
                    section_has_explicit_tag = true;
                }
            }
        }

        if !section_has_stats {
            continue;
        }
        if !is_unique && has_any_advanced_header && !section_has_header && !section_has_explicit_tag
        {
            continue;
        }

        let mut current_header: Option<HeaderMeta<'_>> = None;
        for &line in sec {
            if let Some(hdr) = parse_mod_header(line) {
                current_header = Some(hdr);
                continue;
            }
            if is_property_line(line) {
                continue;
            }

            let lower = line.to_ascii_lowercase();
            let line_is_fractured = lower.contains("(fractured)")
                || current_header.as_ref().and_then(|h| h.mod_type) == Some("fractured");

            let mod_type: &'static str = if line_is_fractured {
                "fractured"
            } else if lower.starts_with("grants skill:") {
                "skill"
            } else if lower.contains("(implicit)") {
                "implicit"
            } else if lower.contains("(rune)") {
                "rune"
            } else if lower.contains("(enchant)") {
                "enchant"
            } else if lower.contains("(desecrated)") {
                "desecrated"
            } else if lower.contains("(crafted)") {
                "crafted"
            } else if let Some(h_type) = current_header.as_ref().and_then(|h| h.mod_type) {
                h_type
            } else if item_class.contains("relic") {
                "sanctum"
            } else {
                "explicit"
            };

            let clean_text = strip_mod_tags(line);
            if clean_text.is_empty() {
                continue;
            }

            if is_armour_slot {
                let is_rune = mod_type == "rune";
                accumulate_local_defense(
                    &clean_text,
                    is_rune,
                    &mut ar_acc,
                    &mut ev_acc,
                    &mut es_acc,
                );
            }

            if line_is_fractured {
                has_fractured = true;
            }

            let affix = current_header.as_ref().and_then(|h| h.affix);
            let entry = ParsedModEntry {
                raw_text: line.to_string(),
                clean_text,
                mod_type: mod_type.to_string(),
                is_fractured: line_is_fractured,
                affix: affix.map(str::to_string),
                affix_name: current_header
                    .as_ref()
                    .and_then(|h| h.affix_name)
                    .map(str::to_string),
                tier: current_header.as_ref().and_then(|h| h.tier),
            };

            if line_is_fractured {
                grouped.fractured.push(entry);
            } else if matches!(mod_type, "implicit" | "enchant" | "rune" | "skill") {
                grouped.implicit.push(entry);
            } else if affix == Some("prefix") {
                grouped.prefix.push(entry);
            } else if affix == Some("suffix") {
                grouped.suffix.push(entry);
            } else {
                grouped.other.push(entry);
            }
        }
    }

    let defenses = CalculatedDefenses {
        armour: disp_armour.map(|(d, aug)| build_defense_detail(d, aug, &ar_acc, quality)),
        evasion: disp_evasion.map(|(d, aug)| build_defense_detail(d, aug, &ev_acc, quality)),
        energy_shield: disp_es.map(|(d, aug)| build_defense_detail(d, aug, &es_acc, quality)),
    };

    RustItemAnalysis {
        modifiers: grouped,
        has_fractured,
        quality: quality.round() as u32,
        defenses,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn poe2_defense_formula_applies_rune_with_local_and_quality_multiplicatively() {
        // Base=100, Flat=50 => 150
        // %Local=80 + %Rune(Iron Rune)=20 => 100% increased => 150 * 2.0 = 300
        // Quality=20% => 300 * 1.2 = 360
        assert_eq!(calculate_poe2_defense(100.0, 50.0, 80.0, 20.0, 20.0), 360);

        // Floor rounding check: (85 + 20) * (1 + (92 + 20)/100) * 1.2 = 105 * 2.12 * 1.2 = 267.12 -> 267
        assert_eq!(calculate_poe2_defense(85.0, 20.0, 92.0, 20.0, 20.0), 267);
    }

    #[test]
    fn parses_implicit_fractured_prefix_suffix_and_defenses() {
        let sample = r#"Item Class: Boots
Rarity: Rare
Rune Goad
Wanderer Shoes
--------
Quality: +20% (augmented)
Evasion Rating: 210 (augmented)
Energy Shield: 81 (augmented)
--------
Sockets: S S
--------
Item Level: 82
--------
{ Implicit Modifier }
5% increased Movement Speed (implicit)
--------
{ Rune Modifier }
20% increased Armour, Evasion and Energy Shield (rune)
--------
{ Prefix Modifier "Cheetah's" (Tier: 1) }
35% increased Movement Speed (fractured)
{ Prefix Modifier "Seraphim's" (Tier: 1) }
92(92-100)% increased Evasion and Energy Shield
{ Suffix Modifier "of the Tempest" (Tier: 3) }
+31(31-35)% to Lightning Resistance"#;

        let res = analyze_poe2_item(sample);
        assert!(res.has_fractured);
        assert_eq!(res.quality, 20);
        assert_eq!(res.modifiers.implicit.len(), 2); // implicit + rune
        assert_eq!(res.modifiers.fractured.len(), 1);
        assert!(res.modifiers.fractured[0].is_fractured);
        assert_eq!(
            res.modifiers.fractured[0].clean_text,
            "35% increased Movement Speed"
        );
        assert_eq!(res.modifiers.prefix.len(), 1);
        assert_eq!(res.modifiers.suffix.len(), 1);

        let ev = res.defenses.evasion.expect("evasion detail");
        assert_eq!(ev.pct_local, 92.0);
        assert_eq!(ev.pct_rune, 20.0);
        assert_eq!(ev.quality, 20.0);
        assert_eq!(ev.total, 210);
        // Without the 20% Iron Rune: Base=83 * (1 + 0.92) * 1.2 = 191.23 -> 191
        assert_eq!(ev.no_rune_total, Some(191));
    }

    #[test]
    fn unique_with_rune_header_keeps_unheaded_explicit_section() {
        let sample = r#"Item Class: Body Armours
Rarity: Unique
Morior Invictus
Grand Regalia
--------
Quality: +20% (augmented)
Armour: 480 (augmented)
--------
Sockets: S S
--------
Item Level: 82
--------
{ Rune Modifier }
20% increased Armour, Evasion and Energy Shield (rune)
--------
250(200-300)% increased Armour, Evasion and Energy Shield
+10% to all Elemental Resistances per Socketed Rune or Soul Core
--------
"A legend forged in golden blood.""#;

        let res = analyze_poe2_item(sample);
        assert_eq!(res.modifiers.implicit.len(), 1);
        assert!(res.modifiers.other.len() >= 2);
        let ar = res.defenses.armour.expect("armour detail");
        assert_eq!(ar.pct_local, 250.0);
        assert_eq!(ar.pct_rune, 20.0);
        assert!(ar.no_rune_total.is_some());
    }

    #[test]
    fn matches_shared_parser_parity_fixtures() {
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct ExpectedMod {
            clean_text: String,
            mod_type: String,
            is_fractured: bool,
        }
        #[derive(serde::Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct ParityCase {
            name: String,
            raw_text: String,
            expected_quality: u32,
            expected_has_fractured: bool,
            expected_mods: Vec<ExpectedMod>,
        }

        let raw = include_str!("../../shared-fixtures/parser_parity.json");
        let cases: Vec<ParityCase> =
            serde_json::from_str(raw).expect("valid parser_parity.json");
        assert!(!cases.is_empty());

        for case in cases {
            let res = analyze_poe2_item(&case.raw_text);
            assert_eq!(
                res.quality, case.expected_quality,
                "quality mismatch in {}",
                case.name
            );
            assert_eq!(
                res.has_fractured, case.expected_has_fractured,
                "has_fractured mismatch in {}",
                case.name
            );

            let actual: Vec<(&str, &str, bool)> = res
                .modifiers
                .implicit
                .iter()
                .chain(res.modifiers.fractured.iter())
                .chain(res.modifiers.prefix.iter())
                .chain(res.modifiers.suffix.iter())
                .chain(res.modifiers.other.iter())
                .map(|m| (m.clean_text.as_str(), m.mod_type.as_str(), m.is_fractured))
                .collect();

            assert_eq!(
                actual.len(),
                case.expected_mods.len(),
                "mod count mismatch in {}: got {:?}",
                case.name,
                actual
            );
            for exp in &case.expected_mods {
                assert!(
                    actual.contains(&(
                        exp.clean_text.as_str(),
                        exp.mod_type.as_str(),
                        exp.is_fractured
                    )),
                    "missing expected mod ({}, {}, {}) in {}; actual={:?}",
                    exp.clean_text,
                    exp.mod_type,
                    exp.is_fractured,
                    case.name,
                    actual
                );
            }
        }
    }

    #[test]
    fn parses_catalyst_quality_on_rings_and_amulets_without_leaking_mods() {
        let sample = "\
Item Class: Rings
Rarity: Rare
Storm Band
Breach Ring
--------
Quality (Attack Modifiers): +40% (augmented)
--------
Item Level: 82
--------
{ Prefix Modifier (Tier: 1) }
+80 to maximum Life";

        let res = analyze_poe2_item(sample);
        assert_eq!(res.quality, 40);
        assert_eq!(res.modifiers.prefix.len(), 1);
        assert!(res.modifiers.other.is_empty());
    }
}
