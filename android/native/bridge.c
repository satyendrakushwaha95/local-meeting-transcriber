/* The app's side of TinyASR's C interface. Recognition calls block, and must all come from one thread. */
#define _GNU_SOURCE
#include <jni.h>
#include <sched.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include "tinyasr/include/tinyasr.h"

/* TinyASR's own default, a wider search, dropped whole sentences of mixed Hindi and English. */
enum { GREEDY = 1 };

static double now(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return t.tv_sec + t.tv_nsec / 1e9;
}

/* From tinyasr.h: keeps the calling thread on the fastest cores. Returns how many there are; 0 if unknown. */
static int pin_to_big_cores(void) {
    int cap[CPU_SETSIZE], n = 0, max = 0, big = 0;
    for (; n < CPU_SETSIZE; n++) {
        char path[64];
        snprintf(path, sizeof path, "/sys/devices/system/cpu/cpu%d/cpu_capacity", n);
        FILE *f = fopen(path, "r");
        if (f == NULL) break;
        if (fscanf(f, "%d", &cap[n]) != 1) cap[n] = 0;
        fclose(f);
        if (cap[n] > max) max = cap[n];
    }
    cpu_set_t set;
    CPU_ZERO(&set);
    for (int i = 0; i < n; i++) if (max > 0 && cap[i] * 10 >= max * 9) { CPU_SET(i, &set); big++; }
    if (big > 0) sched_setaffinity(0, sizeof set, &set);
    return big;
}

static void fail(JNIEnv *env, const char *why) {
    (*env)->ThrowNew(env, (*env)->FindClass(env, "java/lang/IllegalStateException"), why);
}

/* As bytes, because JNI's own strings are not standard UTF-8. */
static jbyteArray text(JNIEnv *env, const char *s) {
    if (s == NULL) { fail(env, "TinyASR returned nothing"); return NULL; }
    jsize n = (jsize) strlen(s);
    jbyteArray out = (*env)->NewByteArray(env, n);
    if (out != NULL) (*env)->SetByteArrayRegion(env, out, 0, n, (const jbyte *) s);
    return out;
}

JNIEXPORT jlong JNICALL Java_app_voicetyping_TinyAsr_load(JNIEnv *env, jobject self, jbyteArray model, jbyteArray vad) {
    char err[512] = "";
    jsize model_size = (*env)->GetArrayLength(env, model), vad_size = (*env)->GetArrayLength(env, vad);
    jbyte *m = (*env)->GetByteArrayElements(env, model, NULL), *v = (*env)->GetByteArrayElements(env, vad, NULL);
    tinyasr_models *models = NULL;
    if (m != NULL && v != NULL) models = tinyasr_load((const uint8_t *) m, model_size, (const uint8_t *) v, vad_size, err, sizeof err);
    if (m != NULL) (*env)->ReleaseByteArrayElements(env, model, m, JNI_ABORT);
    if (v != NULL) (*env)->ReleaseByteArrayElements(env, vad, v, JNI_ABORT);
    if (models == NULL) {
        if (!(*env)->ExceptionCheck(env)) fail(env, err);
        return 0;
    }
    int big = pin_to_big_cores();
    tinyasr_set_threads(models, big > 4 ? 4 : big > 0 ? big : 1);
    return (jlong) models;
}

JNIEXPORT void JNICALL Java_app_voicetyping_TinyAsr_unload(JNIEnv *env, jobject self, jlong models) {
    tinyasr_free((tinyasr_models *) models);
}

JNIEXPORT jlong JNICALL Java_app_voicetyping_TinyAsr_open(JNIEnv *env, jobject self, jlong models, jstring language) {
    char err[512] = "";
    const char *l = (*env)->GetStringUTFChars(env, language, NULL);
    if (l == NULL) return 0;
    tinyasr_session *s = tinyasr_session_new((tinyasr_models *) models, l, now, GREEDY, 0, err, sizeof err);
    (*env)->ReleaseStringUTFChars(env, language, l);
    if (s == NULL) fail(env, err);
    return (jlong) s;
}

JNIEXPORT jbyteArray JNICALL Java_app_voicetyping_TinyAsr_push(JNIEnv *env, jobject self, jlong session, jfloatArray audio) {
    jsize n = (*env)->GetArrayLength(env, audio);
    jfloat *a = (*env)->GetFloatArrayElements(env, audio, NULL);
    if (a == NULL) return NULL;
    const char *events = tinyasr_session_push((tinyasr_session *) session, a, n);
    (*env)->ReleaseFloatArrayElements(env, audio, a, JNI_ABORT);
    return text(env, events);
}

JNIEXPORT jbyteArray JNICALL Java_app_voicetyping_TinyAsr_finish(JNIEnv *env, jobject self, jlong session) {
    return text(env, tinyasr_session_finish((tinyasr_session *) session));
}

JNIEXPORT void JNICALL Java_app_voicetyping_TinyAsr_close(JNIEnv *env, jobject self, jlong session) {
    tinyasr_session_free((tinyasr_session *) session);
}
