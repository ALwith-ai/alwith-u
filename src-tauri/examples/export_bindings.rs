fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("usage: export_bindings <output path>")?;
    alwith_u_lib::bindings().export(specta_typescript::Typescript::default(), path)?;
    Ok(())
}
