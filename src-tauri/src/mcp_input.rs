use super::*;

pub(super) fn parse<T: for<'de> Deserialize<'de>>(args: &Value) -> AppResult<T> {
    serde_json::from_value(args.clone()).map_err(|e| AppError::invalid(format!("Invalid tool input: {e}")))
}

pub(super) fn validate(name: &str, args: &Value, folder: &Path) -> AppResult<()> {
    match name {
        "add_sheet" => {
            let _: AddSheet = parse(args)?;
        }
        "append_to_sheet" => {
            let _: AppendSheet = parse(args)?;
        }
        "add_text" => {
            let _: AddText = parse(args)?;
        }
        "add_shape" => {
            let v: AddShape = parse(args)?;
            if !["ellipse", "rectangle", "diamond", "triangle"].contains(&v.kind.as_str()) {
                return Err(AppError::invalid("Unknown shape kind"));
            }
        }
        "add_arrow" => {
            let _: AddArrow = parse(args)?;
        }
        "add_drawing" => {
            let v: AddDrawing = parse(args)?;
            v.check()?;
        }
        "add_diagram" => {
            let v: AddDiagram = parse(args)?;
            v.check()?;
        }
        "update_shape" => {
            let _: UpdateShape = parse(args)?;
        }
        "delete_shape" => {
            let _: DeleteShape = parse(args)?;
        }
        "place_image" => {
            let v: PlaceImage = parse(args)?;
            image_path(folder, &v.path)?;
        }
        _ => return Err(AppError::not_found("Unknown canvas tool")),
    }
    Ok(())
}

pub(super) fn image_path(folder: &Path, rel: &str) -> AppResult<PathBuf> {
    let path = crate::assets::resolve_path(folder, rel)
        .map_err(|_| AppError::invalid("Path is not a generated image in this inkboard"))?;
    if !path.is_file() {
        return Err(AppError::not_found("File not found (deleted or moved)"));
    }
    use std::io::Read;
    let mut head = [0u8; 32];
    let mut file = std::fs::File::open(&path).map_err(|e| AppError::io("read image", &e))?;
    let size = file.metadata().map_err(|e| AppError::io("read image", &e))?.len();
    if size > 200_000_000 {
        return Err(AppError::invalid("That image is too large"));
    }
    let n = file.read(&mut head).map_err(|e| AppError::io("read image", &e))?;
    if crate::links::sniff::image_format(&head[..n]).is_none() {
        return Err(AppError::invalid("That file is not an image"));
    }
    Ok(path)
}

#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct Empty {}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct TabInput {
    pub(super) tab: String,
}
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct ImportVideo {
    /// A YouTube video link.
    pub(super) url: String,
    /// Also have the inkboard's agent write a `Video: <title>` notes tab.
    pub(super) write_notes: Option<bool>,
}
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct VideoInput {
    /// The 11-character video id or the video's title.
    pub(super) video: String,
}
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct SearchInput {
    /// Words to look for; every word must appear on the line, in any case.
    pub(super) query: String,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct CreateTab {
    pub(super) title: String,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AddSheet {
    pub(super) tab: String,
    pub(super) markdown: String,
    pub(super) near: Option<String>,
    pub(super) font: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AppendSheet {
    pub(super) tab: String,
    pub(super) sheet: String,
    pub(super) markdown: String,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AddText {
    pub(super) tab: String,
    pub(super) text: String,
    pub(super) near: Option<String>,
    pub(super) color: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AddShape {
    pub(super) tab: String,
    pub(super) kind: String,
    pub(super) label: Option<String>,
    pub(super) near: Option<String>,
    pub(super) w: Option<f64>,
    pub(super) h: Option<f64>,
    pub(super) color: Option<String>,
    pub(super) fill: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AddArrow {
    pub(super) tab: String,
    pub(super) from: String,
    pub(super) to: String,
    pub(super) label: Option<String>,
    pub(super) color: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct UpdateShape {
    pub(super) tab: String,
    pub(super) id: String,
    pub(super) label: Option<String>,
    pub(super) color: Option<String>,
    pub(super) fill: Option<String>,
    pub(super) w: Option<f64>,
    pub(super) h: Option<f64>,
    pub(super) x: Option<f64>,
    pub(super) y: Option<f64>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct DeleteShape {
    pub(super) tab: String,
    pub(super) ids: Vec<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct PlaceImage {
    pub(super) tab: String,
    pub(super) path: String,
    pub(super) near: Option<String>,
    pub(super) w: Option<f64>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct DiagramNode {
    pub(super) id: String,
    pub(super) label: String,
    pub(super) shape: Option<String>,
    pub(super) color: Option<String>,
    pub(super) fill: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct DiagramEdge {
    pub(super) from: String,
    pub(super) to: String,
    pub(super) label: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AddDiagram {
    pub(super) tab: String,
    pub(super) layout: String,
    pub(super) direction: Option<String>,
    pub(super) near: Option<String>,
    pub(super) nodes: Vec<DiagramNode>,
    pub(super) edges: Vec<DiagramEdge>,
    pub(super) title: Option<String>,
}
impl AddDiagram {
    pub(super) fn check(&self) -> AppResult<()> {
        if !(1..=60).contains(&self.nodes.len())
            || self.edges.len() > 120
            || !["mindmap", "flow", "tree", "timeline", "cycle", "grid"].contains(&self.layout.as_str())
            || (self.layout == "grid" && !self.edges.is_empty())
            || self.direction.as_deref().is_some_and(|d| d != "right" && d != "down")
        {
            return Err(AppError::invalid("Invalid diagram layout or size"));
        }
        let mut ids = std::collections::HashSet::new();
        for node in &self.nodes {
            if node.id.is_empty() || !ids.insert(&node.id) || !(1..=60).contains(&node.label.chars().count()) {
                return Err(AppError::invalid("Diagram node ids must be unique and labels 1–60 characters"));
            }
        }
        if self.edges.iter().any(|edge| !ids.contains(&edge.from) || !ids.contains(&edge.to)) {
            return Err(AppError::invalid("Diagram edge names an unknown node"));
        }
        Ok(())
    }
}

/// Pen strokes per call, points per stroke and per call, and how far a point may sit from the
/// drawing's origin: a whole picture fits in one call, a runaway one does not.
const MAX_STROKES: usize = 300;
const MAX_STROKE_POINTS: usize = 1000;
const MAX_DRAWING_POINTS: usize = 20_000;
const MAX_DRAWING_EXTENT: f64 = 4000.0;

#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct AddDrawing {
    pub(super) tab: String,
    /// Each stroke is one pen line through `[x, y]` points, in canvas units from the drawing's top left.
    pub(super) strokes: Vec<Stroke>,
    pub(super) near: Option<String>,
    /// The canvas position of point [0, 0], from an earlier add_drawing reply, so a drawing made in
    /// several calls stays together however the view moves. Give both or neither; replaces `near`.
    pub(super) x: Option<f64>,
    pub(super) y: Option<f64>,
    pub(super) color: Option<String>,
    /// Pen width: s, m, l or xl.
    pub(super) size: Option<String>,
}
#[allow(dead_code)] // Fields define the MCP schema and are validated before relay.
#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub(super) struct Stroke {
    pub(super) points: Vec<[f64; 2]>,
    /// Joins the last point back to the first.
    pub(super) closed: Option<bool>,
    /// true (default): a smooth curve through the points; false: straight lines with sharp corners.
    pub(super) smooth: Option<bool>,
    /// This stroke's ink and width, instead of the drawing's.
    pub(super) color: Option<String>,
    pub(super) size: Option<String>,
    /// none, semi or solid; closed strokes only.
    pub(super) fill: Option<String>,
}
impl AddDrawing {
    pub(super) fn check(&self) -> AppResult<()> {
        let total: usize = self.strokes.iter().map(|s| s.points.len()).sum();
        if !(1..=MAX_STROKES).contains(&self.strokes.len())
            || total > MAX_DRAWING_POINTS
            || self.strokes.iter().any(|s| !(1..=MAX_STROKE_POINTS).contains(&s.points.len()))
        {
            return Err(AppError::invalid(format!(
                "A drawing has 1–{MAX_STROKES} strokes of 1–{MAX_STROKE_POINTS} points, {MAX_DRAWING_POINTS} points in all"
            )));
        }
        let points = self.strokes.iter().flat_map(|s| s.points.iter().flatten());
        if points.clone().any(|v| !v.is_finite() || v.abs() > MAX_DRAWING_EXTENT) {
            return Err(AppError::invalid(format!("Drawing points must be numbers within ±{MAX_DRAWING_EXTENT}")));
        }
        if self.x.is_some() != self.y.is_some() {
            return Err(AppError::invalid("Give both x and y, or neither"));
        }
        if self.x.is_some() && self.near.is_some() {
            return Err(AppError::invalid("Give x and y or near, not both"));
        }
        let sizes = std::iter::once(&self.size).chain(self.strokes.iter().map(|s| &s.size));
        if sizes.flatten().any(|s| !["s", "m", "l", "xl"].contains(&s.as_str())) {
            return Err(AppError::invalid("Unknown pen size"));
        }
        for stroke in &self.strokes {
            match stroke.fill.as_deref() {
                None | Some("none") => {}
                Some("semi" | "solid") if stroke.closed == Some(true) => {}
                Some("semi" | "solid") => return Err(AppError::invalid("Only a closed stroke has a fill")),
                Some(_) => return Err(AppError::invalid("Unknown fill")),
            }
        }
        Ok(())
    }
}
