import groovy.json.JsonSlurper
import java.net.URI
import java.security.MessageDigest
import java.util.zip.GZIPInputStream

plugins { id("com.android.application") version "9.5.3" }

val ndk = "30.0.16248370"
val oldestAndroid = 29

android {
    namespace = "app.voicetyping"
    compileSdk = 37
    ndkVersion = ndk
    defaultConfig {
        applicationId = "app.voicetyping"
        minSdk = oldestAndroid
        targetSdk = 37
        versionCode = 3
        versionName = "0.3.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    // Signed with this computer's own debug key, which is enough to install the app yourself but not for a store.
    buildTypes {
        release {
            signingConfig = signingConfigs.getByName("debug")
            // Leaves out the parts of the Kotlin library that the app does not use.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    // The recorded meetings of the desktop app's tests.
    sourceSets { getByName("androidTest").assets.directories.add("../../tests/fixtures") }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}

/** Puts the TinyASR pack in the app. Addresses and checksums come from the desktop app's catalogue. */
abstract class BundleModels : DefaultTask() {
    @get:InputFile abstract val catalogue: RegularFileProperty
    @get:Internal abstract val downloads: DirectoryProperty
    @get:InputFiles @get:PathSensitive(PathSensitivity.NAME_ONLY) abstract val licences: ConfigurableFileCollection
    @get:OutputDirectory abstract val output: DirectoryProperty

    @TaskAction fun run() {
        output.get().asFile.listFiles()?.forEach { it.delete() } // files of an earlier version
        val models = (JsonSlurper().parse(catalogue.get().asFile) as Map<*, *>)["models"] as List<*>
        fun model(id: String) = models.map { it as Map<*, *> }.first { it["id"] == id }
        fun put(id: String, file: String, saveAs: String) {
            val download = (model(id)["downloads"] as List<*>).map { it as Map<*, *> }.first { it["saveAs"] == file }
            val kept = downloads.file("${download["sha256"]}").get().asFile
            if (!kept.exists()) {
                val part = File("$kept.part").apply { parentFile.mkdirs() }
                URI("${download["url"]}").toURL().openStream().use { from -> part.outputStream().use { from.copyTo(it) } }
                val sum = MessageDigest.getInstance("SHA-256").digest(part.readBytes()).joinToString("") { "%02x".format(it) }
                check(sum == download["sha256"]) { "$file does not match its checksum" }
                check(part.renameTo(kept))
            }
            val packed = kept.inputStream()
            (if (file.endsWith(".gz")) GZIPInputStream(packed) else packed).use { from ->
                output.file(saveAs).get().asFile.outputStream().use { from.copyTo(it) }
            }
        }
        put("tinyasr-hi", "hi-mr-ur.tzf.gz", "hindi.tzf")
        put("tinyasr-hi", "silero_vad.onnx.gz", "speech.onnx")
        val names = mapOf("LICENSE" to "licence-tinyasr.txt")
        licences.forEach { it.copyTo(output.file(names[it.name] ?: it.name).get().asFile, overwrite = true) }
    }
}

/** Compiles TinyASR (Rust) and the bridge to it (C) into one library for 64-bit phones. */
abstract class BuildNative : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val sources: ConfigurableFileCollection
    @get:Internal abstract val folder: DirectoryProperty
    @get:Internal abstract val sdk: DirectoryProperty
    @get:Input abstract val ndkVersion: Property<String>
    @get:Input abstract val oldestAndroid: Property<Int>
    @get:Internal abstract val work: DirectoryProperty
    @get:OutputDirectory abstract val output: DirectoryProperty
    @get:Inject abstract val exec: ExecOperations

    @TaskAction fun run() {
        val windows = System.getProperty("os.name").startsWith("Windows")
        val toolchains = sdk.dir("ndk/${ndkVersion.get()}/toolchains/llvm/prebuilt").get().asFile
        val tools = toolchains.listFiles()?.firstOrNull { it.isDirectory } ?: error("Install the Android NDK ${ndkVersion.get()} (see README.md)")
        val clang = File(tools, "bin/clang" + if (windows) ".exe" else "")
        val installed = File(System.getProperty("user.home"), ".cargo/bin/cargo" + if (windows) ".exe" else "")
        val target = work.get().asFile
        exec.exec {
            workingDir = folder.dir("tinyasr").get().asFile
            environment("CARGO_TARGET_DIR", target.path)
            commandLine(if (installed.exists()) installed.path else "cargo", "build", "--release", "--features", "c-api", "--target", "aarch64-linux-android")
        }
        val library = output.file("arm64-v8a/libvoicetyping.so").get().asFile.apply { parentFile.mkdirs() }
        exec.exec {
            workingDir = folder.get().asFile
            commandLine(clang.path, "--target=aarch64-linux-android${oldestAndroid.get()}", "-O2", "-Wall", "-fPIC", "-shared", "-s", "-Wl,--gc-sections", "-Wl,--exclude-libs,ALL",
                "-Wl,-z,max-page-size=16384", "bridge.c", File(target, "aarch64-linux-android/release/libtinyasr.a").path, "-lm", "-ldl", "-landroid", "-o", library.path)
        }
    }
}

val bundleModels = tasks.register<BundleModels>("bundleModels") {
    catalogue = rootProject.file("../config/models.json")
    downloads = layout.buildDirectory.dir("downloads")
    licences.from(listOf("licences.txt", "licence-silero-vad.txt", "licence-anek.txt", "tinyasr/LICENSE").map { rootProject.file("native/$it") })
}
val buildNative = tasks.register<BuildNative>("buildNative") {
    folder = rootProject.file("native")
    sources.from(rootProject.fileTree("native") { exclude("tinyasr/target", "tinyasr/Cargo.lock") })
    sdk = androidComponents.sdkComponents.sdkDirectory
    ndkVersion = ndk
    oldestAndroid = project.extensions.getByType<com.android.build.api.dsl.ApplicationExtension>().defaultConfig.minSdk
    work = layout.buildDirectory.dir("rust")
}
androidComponents.onVariants { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(bundleModels, BundleModels::output)
    variant.sources.jniLibs?.addGeneratedSourceDirectory(buildNative, BuildNative::output)
}
