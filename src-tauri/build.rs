fn main() {
    // Tauri embeds the frontend at compile time. Without this, changing only
    // HTML/CSS leaves the previously embedded assets in the binary.
    println!("cargo:rerun-if-changed=../src");
    tauri_build::build()
}
