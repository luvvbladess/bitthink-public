package space.bitsync.android

import android.content.Context
import org.robolectric.RuntimeEnvironment
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ParityApiContractsTest {
    private lateinit var server: MockWebServer
    private lateinit var api: ApiSession

    @Before
    fun setup() {
        val cert = HeldCertificate.Builder()
            .commonName("localhost")
            .addSubjectAlternativeName("localhost")
            .addSubjectAlternativeName("127.0.0.1")
            .build()
        val serverCerts = HandshakeCertificates.Builder().heldCertificate(cert).build()
        val clientCerts = HandshakeCertificates.Builder().addTrustedCertificate(cert.certificate).build()
        server = MockWebServer()
        server.useHttps(serverCerts.sslSocketFactory(), false)
        server.start(java.net.InetAddress.getByName("127.0.0.1"), 0)
        val ctx = RuntimeEnvironment.getApplication()
        val client = OkHttpClient.Builder().sslSocketFactory(clientCerts.sslSocketFactory(), clientCerts.trustManager).build()
        api = ApiSession(ctx, "https://127.0.0.1:${server.port}/api", client)
    }

    @After
    fun tearDown() { server.shutdown() }

    @Test
    fun registerSendsExpectedPayloadAndStoresTokens() {
        server.enqueue(MockResponse().setBody("""{"access_token":"a1","refresh_token":"r1","token_type":"bearer"}"""))
        try {
            api.register("user@example.com", "secret123", "Alex")
        } catch (_: java.security.KeyStoreException) {
            // AndroidKeyStore provider is unavailable in Robolectric JVM; tokens are already parsed in memory.
        }
        val req = server.takeRequest()
        assertEquals("/api/auth/register", req.path)
        val body = JSONObject(req.body.readUtf8())
        assertEquals("user@example.com", body.getString("email"))
        assertEquals("secret123", body.getString("password"))
        assertEquals("Alex", body.getString("first_name"))
        assertEquals("a1", api.access)
    }

    @Test
    fun transcribeAudioPostsMultipartToMediaEndpoint() {
        server.enqueue(MockResponse().setBody("""{"text":"Привет мир"}"""))
        val temp = File.createTempFile("voice-test", ".m4a").apply { writeBytes(byteArrayOf(1, 2, 3, 4)) }
        try {
            val raw = api.transcribeAudio(temp, "voice.m4a", "audio/mp4")
            val req = server.takeRequest()
            assertEquals("/api/media/audio/transcribe", req.path)
            assertTrue(req.getHeader("Content-Type")?.contains("multipart/form-data") == true)
            assertEquals("Привет мир", JSONObject(raw).getString("text"))
        } finally {
            temp.delete()
        }
    }

    @Test
    fun groupingConversationsPlacesPinnedAndDatesCorrectly() {
        val entries = listOf(
            JSONObject().put("id", "c1").put("title", "Pinned").put("updated_at", "2020-01-01T00:00:00Z"),
            JSONObject().put("id", "c2").put("title", "Today").put("updated_at", java.time.Instant.now().toString()),
            JSONObject().put("id", "c3").put("title", "Old").put("updated_at", "2021-05-10T00:00:00Z")
        )
        val grouped = groupConversations(entries, pinned = setOf("c1"), activeJobs = setOf("c2"))
        val headers = grouped.filterIsInstance<DrawerRow.Header>().map { it.title }
        assertTrue(headers.contains("Закреплённые"))
        assertTrue(headers.contains("Сегодня"))
        assertTrue(headers.contains("Ранее"))
        val activeChat = grouped.filterIsInstance<DrawerRow.Chat>().first { it.json.getString("id") == "c2" }
        assertTrue(activeChat.active)
    }
}
