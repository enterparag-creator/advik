package com.advik.agent;

public final class AdvikLlama {
    private static final boolean AVAILABLE;

    static {
        boolean loaded = false;
        try {
            System.loadLibrary("advik_llama");
            loaded = true;
        } catch (Throwable t) {
            loaded = false;
        }
        AVAILABLE = loaded;
    }

    private AdvikLlama() {}

    public static boolean isAvailable() {
        return AVAILABLE;
    }

    public static native boolean nativeLoadModel(String path, int nCtx, int nThreads);
    public static native void nativeUnloadModel();
    public static native boolean nativeIsLoaded();
    public static native void nativeStop();
    public static native String nativeGenerate(
            String systemPrompt,
            String[] roles,
            String[] contents,
            int maxTokens,
            float temperature
    );
}
