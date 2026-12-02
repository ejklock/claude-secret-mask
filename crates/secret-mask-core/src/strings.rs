//! Rewriting every string leaf of a JSON value.

use serde_json::{Map, Value};

/// Maps every string leaf: arrays and objects are recursed, any other value is kept. The flag
/// is true when some leaf came back different from what went in.
pub fn map_strings(value: &Value, map: &dyn Fn(&str) -> String) -> (Value, bool) {
    match value {
        Value::String(text) => {
            let mapped = map(text);
            let changed = mapped != *text;
            (Value::String(mapped), changed)
        }
        Value::Array(items) => {
            let mut changed = false;
            let mapped = items
                .iter()
                .map(|item| {
                    let (value, item_changed) = map_strings(item, map);
                    changed |= item_changed;
                    value
                })
                .collect();
            (Value::Array(mapped), changed)
        }
        Value::Object(entries) => {
            let mut changed = false;
            let mut mapped = Map::new();
            for (key, item) in entries {
                let (value, item_changed) = map_strings(item, map);
                changed |= item_changed;
                mapped.insert(key.clone(), value);
            }
            (Value::Object(mapped), changed)
        }
        other => (other.clone(), false),
    }
}
