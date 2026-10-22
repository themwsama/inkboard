//! Lines for the non-sheet sections of the mirror: shapes, arrows, text boxes, images, ink.
use std::collections::HashMap;

use serde_json::Value;

use crate::mirror::richtext_md::plain_text;

pub struct Records<'a> {
    pub shapes: Vec<&'a Value>,
    by_id: HashMap<&'a str, &'a Value>,
    bindings: Vec<&'a Value>,
}

impl<'a> Records<'a> {
    pub fn from_store(store: &'a Value) -> Self {
        let records: Vec<&Value> = store.as_object().map(|m| m.values().collect()).unwrap_or_default();
        let of_type = |t: &str| records.iter().copied().filter(|r| str_at(r, "typeName") == t).collect::<Vec<_>>();
        let shapes = of_type("shape");
        let by_id = shapes.iter().map(|s| (str_at(s, "id"), *s)).collect();
        Self { shapes, by_id, bindings: of_type("binding") }
    }

    pub fn of_kind(&self, kind: &str) -> Vec<&'a Value> {
        let mut found: Vec<&Value> = self.shapes.iter().copied().filter(|s| str_at(s, "type") == kind).collect();
        found.sort_by(|a, b| {
            let (ax, ay) = self.position(a);
            let (bx, by) = self.position(b);
            ay.total_cmp(&by).then(ax.total_cmp(&bx)).then(str_at(a, "id").cmp(str_at(b, "id")))
        });
        found
    }

    /// Page position: the shape's offset plus every parent shape's offset (rotation ignored).
    pub fn position(&self, shape: &Value) -> (f64, f64) {
        let own = (num_at(shape, "x"), num_at(shape, "y"));
        match self.by_id.get(str_at(shape, "parentId")) {
            Some(parent) => {
                let (px, py) = self.position(parent);
                (own.0 + px, own.1 + py)
            }
            None => own,
        }
    }

    fn label(&self, shape_id: &str) -> String {
        match self.by_id.get(shape_id) {
            Some(shape) => match label_of(shape) {
                Some(text) => quoted(&text),
                None => format!("({})", short_id(shape)),
            },
            None => "(gone)".to_string(),
        }
    }

    fn arrow_end(&self, arrow: &Value, terminal: &str) -> String {
        let bound = self.bindings.iter().find(|b| {
            str_at(b, "fromId") == str_at(arrow, "id")
                && b.get("props").map(|p| str_at(p, "terminal")) == Some(terminal)
        });
        match bound {
            Some(binding) => self.label(str_at(binding, "toId")),
            None => {
                let (x, y) = self.position(arrow);
                let point = arrow.get("props").and_then(|p| p.get(terminal));
                let px = point.map(|p| num_at(p, "x")).unwrap_or_default();
                let py = point.map(|p| num_at(p, "y")).unwrap_or_default();
                format!("({},{})", round(x + px), round(y + py))
            }
        }
    }

    pub fn shape_lines(&self) -> Vec<String> {
        let geos = self.of_kind("geo").into_iter().map(|g| {
            let props = props_of(g);
            let (x, y) = self.position(g);
            let label = label_of(g).map(|t| format!(" {}", quoted(&t))).unwrap_or_default();
            format!(
                "- ({}) {}{label} at ({},{}) {}×{} {}",
                short_id(g),
                str_at(props, "geo"),
                round(x),
                round(y),
                round(num_at(props, "w")),
                round(num_at(props, "h")),
                color_of(g)
            )
        });
        let arrows = self.of_kind("arrow").into_iter().map(|a| {
            let label = label_of(a).map(|t| format!(" label {}", quoted(&t))).unwrap_or_default();
            format!(
                "- ({}) {} → {}{label} {}",
                short_id(a),
                self.arrow_end(a, "start"),
                self.arrow_end(a, "end"),
                color_of(a)
            )
        });
        geos.chain(arrows).collect()
    }

    pub fn text_lines(&self) -> Vec<String> {
        self.of_kind("text")
            .into_iter()
            .map(|t| format!("- ({}) {}", short_id(t), quoted(&label_of(t).unwrap_or_default())))
            .collect()
    }

    pub fn image_lines(&self) -> Vec<String> {
        self.of_kind("image")
            .into_iter()
            .map(|i| {
                let props = props_of(i);
                format!("- ({}) image {}×{}", short_id(i), round(num_at(props, "w")), round(num_at(props, "h")))
            })
            .collect()
    }

    pub fn stroke_count(&self) -> usize {
        self.shapes.iter().filter(|s| matches!(str_at(s, "type"), "draw" | "highlight")).count()
    }
}

pub fn str_at<'v>(value: &'v Value, key: &str) -> &'v str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

pub fn num_at(value: &Value, key: &str) -> f64 {
    value.get(key).and_then(Value::as_f64).unwrap_or_default()
}

pub fn props_of(shape: &Value) -> &Value {
    shape.get("props").unwrap_or(&Value::Null)
}

/// `shape:abc` of type `geo` is written `geo:abc`.
pub fn short_id(shape: &Value) -> String {
    let id = str_at(shape, "id");
    format!("{}:{}", str_at(shape, "type"), id.strip_prefix("shape:").unwrap_or(id))
}

fn label_of(shape: &Value) -> Option<String> {
    let text = plain_text(props_of(shape).get("richText")?);
    (!text.is_empty()).then_some(text)
}

fn color_of(shape: &Value) -> &str {
    match str_at(props_of(shape), "color") {
        "" => "black",
        color => color,
    }
}

fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "\\\""))
}

fn round(n: f64) -> i64 {
    n.round() as i64
}
