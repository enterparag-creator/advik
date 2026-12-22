#include <jni.h>
#include <android/log.h>
#include <atomic>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

#include "llama.h"

#define TAG "AdvikLlama"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

namespace {
std::mutex g_mutex;
std::atomic<bool> g_stop{false};
std::atomic<bool> g_backend_ready{false};

llama_model* g_model = nullptr;
llama_context* g_ctx = nullptr;
std::string g_loaded_path;
int g_n_ctx = 2048;

void ensure_backend() {
    bool expected = false;
    if (g_backend_ready.compare_exchange_strong(expected, true)) {
        llama_backend_init();
    }
}

void unload_locked() {
    if (g_ctx) {
        llama_free(g_ctx);
        g_ctx = nullptr;
    }
    if (g_model) {
        llama_model_free(g_model);
        g_model = nullptr;
    }
    g_loaded_path.clear();
}

std::string jstring_to_std(JNIEnv* env, jstring s) {
    if (!s) return "";
    const char* chars = env->GetStringUTFChars(s, nullptr);
    if (!chars) return "";
    std::string out(chars);
    env->ReleaseStringUTFChars(s, chars);
    return out;
}

std::string format_chat_fallback(const std::vector<std::pair<std::string, std::string>>& msgs) {
    std::string prompt;
    for (const auto& m : msgs) {
        prompt += "<|im_start|>" + m.first + "\n" + m.second + "<|im_end|>\n";
    }
    prompt += "<|im_start|>assistant\n";
    return prompt;
}

std::string format_chat(const std::vector<std::pair<std::string, std::string>>& msgs) {
    const char* tmpl = llama_model_chat_template(g_model, nullptr);
    if (!tmpl || !*tmpl) {
        return format_chat_fallback(msgs);
    }
    std::vector<llama_chat_message> chat;
    chat.reserve(msgs.size());
    size_t total_chars = 0;
    for (const auto& m : msgs) {
        chat.push_back({m.first.c_str(), m.second.c_str()});
        total_chars += m.first.size() + m.second.size() + 32;
    }
    std::vector<char> buf(total_chars * 2 + 256);
    int32_t n = llama_chat_apply_template(tmpl, chat.data(), chat.size(), true, buf.data(), (int32_t)buf.size());
    if (n > (int32_t)buf.size()) {
        buf.resize((size_t)n + 64);
        n = llama_chat_apply_template(tmpl, chat.data(), chat.size(), true, buf.data(), (int32_t)buf.size());
    }
    if (n <= 0) {
        return format_chat_fallback(msgs);
    }
    return std::string(buf.data(), (size_t)n);
}

void strip_trailing_stops(std::string& s) {
    static const char* kStops[] = {"<|im_end|>", "<|endoftext|>", "<|eot_id|>", "</s>"};
    for (const char* stop : kStops) {
        size_t pos = s.find(stop);
        if (pos != std::string::npos) {
            s.resize(pos);
        }
    }
}

bool contains_stop_token(const std::string& s) {
    return s.find("<|im_end|>") != std::string::npos ||
           s.find("<|endoftext|>") != std::string::npos ||
           s.find("<|eot_id|>") != std::string::npos;
}
} // namespace

extern "C" {

JNIEXPORT jboolean JNICALL
Java_com_advik_agent_AdvikLlama_nativeLoadModel(
        JNIEnv* env, jclass /*cls*/, jstring jpath, jint nCtx, jint nThreads) {
    std::lock_guard<std::mutex> lock(g_mutex);
    ensure_backend();
    std::string path = jstring_to_std(env, jpath);
    if (path.empty()) return JNI_FALSE;

    if (g_model && g_ctx && g_loaded_path == path) {
        return JNI_TRUE;
    }

    unload_locked();

    llama_model_params mparams = llama_model_default_params();
    mparams.n_gpu_layers = 0; // Safe universal CPU inference on Android ARM64
    g_model = llama_model_load_from_file(path.c_str(), mparams);
    if (!g_model) {
        LOGE("Failed to load model: %s", path.c_str());
        return JNI_FALSE;
    }

    llama_context_params cparams = llama_context_default_params();
    int ctx_size = nCtx > 256 ? nCtx : 2048;
    int threads = nThreads > 0 ? nThreads : 4;
    cparams.n_ctx = (uint32_t)ctx_size;
    cparams.n_batch = 256;
    cparams.n_ubatch = 256;
    cparams.n_threads = threads;
    cparams.n_threads_batch = threads;

    g_ctx = llama_init_from_model(g_model, cparams);
    if (!g_ctx) {
        LOGE("Failed to init context for model: %s", path.c_str());
        llama_model_free(g_model);
        g_model = nullptr;
        return JNI_FALSE;
    }

    g_n_ctx = ctx_size;
    g_loaded_path = path;
    LOGI("Loaded model %s (ctx=%d, threads=%d)", path.c_str(), ctx_size, threads);
    return JNI_TRUE;
}

JNIEXPORT void JNICALL
Java_com_advik_agent_AdvikLlama_nativeUnloadModel(JNIEnv* /*env*/, jclass /*cls*/) {
    g_stop.store(true);
    std::lock_guard<std::mutex> lock(g_mutex);
    unload_locked();
}

JNIEXPORT jboolean JNICALL
Java_com_advik_agent_AdvikLlama_nativeIsLoaded(JNIEnv* /*env*/, jclass /*cls*/) {
    std::lock_guard<std::mutex> lock(g_mutex);
    return (g_model != nullptr && g_ctx != nullptr) ? JNI_TRUE : JNI_FALSE;
}

JNIEXPORT void JNICALL
Java_com_advik_agent_AdvikLlama_nativeStop(JNIEnv* /*env*/, jclass /*cls*/) {
    g_stop.store(true);
}

JNIEXPORT jstring JNICALL
Java_com_advik_agent_AdvikLlama_nativeGenerate(
        JNIEnv* env, jclass /*cls*/,
        jstring jsys, jobjectArray jroles, jobjectArray jcontents,
        jint maxTokens, jfloat temperature) {
    g_stop.store(false);
    std::lock_guard<std::mutex> lock(g_mutex);

    if (!g_model || !g_ctx) {
        return env->NewStringUTF("ERROR: No on-device model loaded.");
    }

    std::vector<std::pair<std::string, std::string>> msgs;
    std::string sys = jstring_to_std(env, jsys);
    if (!sys.empty()) {
        msgs.emplace_back("system", sys);
    }

    if (jroles && jcontents) {
        jsize nr = env->GetArrayLength(jroles);
        jsize nc = env->GetArrayLength(jcontents);
        jsize n = nr < nc ? nr : nc;
        for (jsize i = 0; i < n; ++i) {
            auto r = (jstring)env->GetObjectArrayElement(jroles, i);
            auto c = (jstring)env->GetObjectArrayElement(jcontents, i);
            msgs.emplace_back(jstring_to_std(env, r), jstring_to_std(env, c));
            env->DeleteLocalRef(r);
            env->DeleteLocalRef(c);
        }
    }

    std::string prompt = format_chat(msgs);
    const llama_vocab* vocab = llama_model_get_vocab(g_model);

    // Tokenize prompt
    int32_t est = -(llama_tokenize(vocab, prompt.c_str(), (int32_t)prompt.size(), nullptr, 0, true, true));
    if (est <= 0) est = (int32_t)prompt.size() + 16;
    std::vector<llama_token> tokens((size_t)est + 8);
    int32_t n_tok = llama_tokenize(vocab, prompt.c_str(), (int32_t)prompt.size(), tokens.data(), (int32_t)tokens.size(), true, true);
    if (n_tok <= 0) {
        return env->NewStringUTF("ERROR: Prompt tokenization failed.");
    }
    tokens.resize((size_t)n_tok);

    // Keep room for generation inside context window
    int32_t max_new = maxTokens > 16 ? maxTokens : 384;
    int32_t max_prompt = g_n_ctx - max_new - 16;
    if (max_prompt < 128) max_prompt = 128;
    if ((int32_t)tokens.size() > max_prompt) {
        // Keep beginning of system prompt and tail of conversation
        size_t keep_tail = (size_t)max_prompt;
        std::vector<llama_token> trimmed(tokens.end() - keep_tail, tokens.end());
        tokens.swap(trimmed);
    }

    llama_memory_clear(llama_get_memory(g_ctx), true);

    // Prefill in chunks of 256
    const int32_t chunk = 256;
    for (int32_t pos = 0; pos < (int32_t)tokens.size(); pos += chunk) {
        if (g_stop.load()) {
            return env->NewStringUTF("");
        }
        int32_t count = (pos + chunk <= (int32_t)tokens.size()) ? chunk : ((int32_t)tokens.size() - pos);
        llama_batch batch = llama_batch_get_one(tokens.data() + pos, count);
        if (llama_decode(g_ctx, batch) != 0) {
            LOGE("llama_decode failed during prefill at pos=%d", pos);
            return env->NewStringUTF("ERROR: On-device inference failed during prompt processing.");
        }
    }

    // Configure sampler chain
    llama_sampler_chain_params sparams = llama_sampler_chain_default_params();
    llama_sampler* smpl = llama_sampler_chain_init(sparams);
    if (temperature <= 0.05f) {
        llama_sampler_chain_add(smpl, llama_sampler_init_greedy());
    } else {
        llama_sampler_chain_add(smpl, llama_sampler_init_top_k(40));
        llama_sampler_chain_add(smpl, llama_sampler_init_top_p(0.90f, 1));
        llama_sampler_chain_add(smpl, llama_sampler_init_min_p(0.05f, 1));
        llama_sampler_chain_add(smpl, llama_sampler_init_temp(temperature));
        llama_sampler_chain_add(smpl, llama_sampler_init_dist(LLAMA_DEFAULT_SEED));
    }

    std::string output;
    output.reserve(512);
    char piece[256];

    for (int32_t i = 0; i < max_new; ++i) {
        if (g_stop.load()) break;
        llama_token tok = llama_sampler_sample(smpl, g_ctx, -1);
        if (llama_vocab_is_eog(vocab, tok)) break;

        int32_t plen = llama_token_to_piece(vocab, tok, piece, sizeof(piece), 0, true);
        if (plen > 0) {
            output.append(piece, (size_t)plen);
            if (contains_stop_token(output)) break;
        }

        llama_token next_tok = tok;
        llama_batch next_batch = llama_batch_get_one(&next_tok, 1);
        if (llama_decode(g_ctx, next_batch) != 0) break;
    }

    llama_sampler_free(smpl);
    strip_trailing_stops(output);
    return env->NewStringUTF(output.c_str());
}

} // extern "C"
