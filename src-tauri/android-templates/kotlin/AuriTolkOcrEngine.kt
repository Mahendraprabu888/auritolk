package com.auritolk.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import com.google.mlkit.vision.text.devanagari.DevanagariTextRecognizerOptions
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import com.google.mlkit.vision.text.korean.KoreanTextRecognizerOptions
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/**
 * 100% offline, $0 standalone Google ML Kit Text Recognition v2 (16.0.1) engine for signs, menus,
 * and documents across Latin, Chinese, Japanese, Korean, and Devanagari (Hindi/Marathi/Nepali) scripts.
 */
class AuriTolkOcrEngine {

    private val recognizers = ConcurrentHashMap<String, TextRecognizer>()
    private val decodeExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "AuriTolk-OCR").apply { isDaemon = true }
    }

    private fun getRecognizer(scriptKey: String): TextRecognizer {
        return recognizers.getOrPut(scriptKey) {
            when (scriptKey) {
                "chinese" -> TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build())
                "japanese" -> TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
                "korean" -> TextRecognition.getClient(KoreanTextRecognizerOptions.Builder().build())
                "devanagari" -> TextRecognition.getClient(DevanagariTextRecognizerOptions.Builder().build())
                else -> TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
            }
        }
    }

    private fun resolveScriptOrder(scriptHint: String): List<String> {
        val clean = scriptHint.trim().lowercase(Locale.ROOT).substringBefore('-')
        return when (clean) {
            "zh", "yue", "cmn", "chinese" -> listOf("chinese")
            "ja", "japanese" -> listOf("japanese")
            "ko", "korean" -> listOf("korean")
            "hi", "mr", "ne", "sa", "devanagari" -> listOf("devanagari")
            "en", "ms", "id", "es", "fr", "de", "pt", "it", "vi", "tl", "fil", "nl", "tr", "pl", "latin" -> listOf("latin")
            // Auto mode: Chinese recognizer reads both Chinese + Latin in one pass; fall back to JA/KO/Devanagari if needed
            else -> listOf("chinese", "japanese", "korean", "devanagari", "latin")
        }
    }

    fun recognizeBase64Image(
        reqId: String,
        base64Image: String,
        scriptHint: String,
        onComplete: (JSONObject) -> Unit
    ) {
        decodeExecutor.execute {
            try {
                val rawPayload = base64Image.substringAfter("base64,", base64Image).trim()
                if (rawPayload.isEmpty()) {
                    onComplete(errorPayload(reqId, "Empty image payload."))
                    return@execute
                }
                val bytes = Base64.decode(rawPayload, Base64.DEFAULT)
                val bitmap = decodeDownsampledBitmap(bytes, maxDim = 1800)
                if (bitmap == null) {
                    onComplete(errorPayload(reqId, "Could not decode image. Use JPG, PNG, or WebP."))
                    return@execute
                }

                val width = bitmap.width.coerceAtLeast(1)
                val height = bitmap.height.coerceAtLeast(1)
                val image = InputImage.fromBitmap(bitmap, 0)
                val order = resolveScriptOrder(scriptHint)
                runRecognizerChain(reqId, image, bitmap, width, height, order, 0, null, "", onComplete)
            } catch (t: Throwable) {
                onComplete(errorPayload(reqId, t.localizedMessage ?: "Offline OCR failed."))
            }
        }
    }

    private fun runRecognizerChain(
        reqId: String,
        image: InputImage,
        bitmap: Bitmap,
        width: Int,
        height: Int,
        order: List<String>,
        index: Int,
        bestResult: Text?,
        bestScript: String,
        onComplete: (JSONObject) -> Unit
    ) {
        if (index >= order.size) {
            safeRecycle(bitmap)
            onComplete(buildResultPayload(reqId, bestResult, bestScript, width, height))
            return
        }

        val scriptKey = order[index]
        val recognizer = try {
            getRecognizer(scriptKey)
        } catch (_: Throwable) {
            runRecognizerChain(reqId, image, bitmap, width, height, order, index + 1, bestResult, bestScript, onComplete)
            return
        }

        recognizer.process(image)
            .addOnSuccessListener { visionText ->
                val text = visionText.text.trim()
                val nextBest = if (text.length > (bestResult?.text?.trim()?.length ?: 0)) visionText else bestResult
                val nextScript = if (nextBest === visionText) scriptKey else bestScript

                // If explicit script OR high-signal text found (CJK/Hangul/Devanagari or rich Latin), stop early!
                val isSingle = order.size == 1
                val hasRichMatch = text.length >= 6 || containsTargetScript(text, scriptKey)
                if (isSingle || (text.isNotEmpty() && hasRichMatch)) {
                    safeRecycle(bitmap)
                    onComplete(buildResultPayload(reqId, nextBest, nextScript, width, height))
                } else {
                    runRecognizerChain(reqId, image, bitmap, width, height, order, index + 1, nextBest, nextScript, onComplete)
                }
            }
            .addOnFailureListener {
                runRecognizerChain(reqId, image, bitmap, width, height, order, index + 1, bestResult, bestScript, onComplete)
            }
    }

    private fun containsTargetScript(text: String, scriptKey: String): Boolean {
        return when (scriptKey) {
            "chinese" -> text.any { it in '\u4E00'..'\u9FFF' }
            "japanese" -> text.any { it in '\u3040'..'\u30FF' }
            "korean" -> text.any { it in '\uAC00'..'\uD7AF' }
            "devanagari" -> text.any { it in '\u0900'..'\u097F' }
            else -> text.any { it.isLetterOrDigit() }
        }
    }

    private fun buildResultPayload(
        reqId: String,
        visionText: Text?,
        scriptKey: String,
        width: Int,
        height: Int
    ): JSONObject {
        val blocksArr = JSONArray()
        val fullText = visionText?.text?.trim().orEmpty()
        if (visionText != null) {
            for (block in visionText.textBlocks) {
                val clean = block.text.trim()
                if (clean.isEmpty()) continue
                val rect = block.boundingBox
                val item = JSONObject()
                    .put("text", clean)
                    .put("lang", block.recognizedLanguage)
                if (rect != null) {
                    item.put("x", (rect.left.toDouble() / width).coerceIn(0.0, 1.0))
                    item.put("y", (rect.top.toDouble() / height).coerceIn(0.0, 1.0))
                    item.put("w", (rect.width().toDouble() / width).coerceIn(0.0, 1.0))
                    item.put("h", (rect.height().toDouble() / height).coerceIn(0.0, 1.0))
                }
                blocksArr.put(item)
            }
        }
        return JSONObject()
            .put("reqId", reqId)
            .put("text", fullText)
            .put("script", scriptKey.ifBlank { "latin" })
            .put("blocks", blocksArr)
            .put("error", "")
    }

    private fun errorPayload(reqId: String, message: String): JSONObject {
        return JSONObject()
            .put("reqId", reqId)
            .put("text", "")
            .put("script", "latin")
            .put("blocks", JSONArray())
            .put("error", message)
    }

    private fun decodeDownsampledBitmap(bytes: ByteArray, maxDim: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
        val w = bounds.outWidth
        val h = bounds.outHeight
        if (w <= 0 || h <= 0) return null
        var sample = 1
        while ((w / sample) > maxDim || (h / sample) > maxDim) {
            sample *= 2
        }
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    }

    private fun safeRecycle(bitmap: Bitmap) {
        try {
            if (!bitmap.isRecycled) bitmap.recycle()
        } catch (_: Throwable) {
            // Ignore
        }
    }

    fun release() {
        recognizers.values.forEach { rec ->
            try {
                rec.close()
            } catch (_: Throwable) {
                // Ignore
            }
        }
        recognizers.clear()
        decodeExecutor.shutdown()
    }
}
