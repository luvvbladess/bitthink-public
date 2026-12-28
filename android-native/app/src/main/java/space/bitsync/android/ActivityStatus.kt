package space.bitsync.android

internal data class ActivityStep(val kind: String, val title: String, val detail: String? = null)
internal data class ActivitySnapshot(
    val currentTitle: String,
    val steps: List<ActivityStep>,
    val domains: List<String>
)

/**
 * Exact Kotlin port of frontend/src/components/ActivityFeed.tsx.
 * Turns raw server status lines into crisp, plain-Russian agent actions + safe public domain pills,
 * while hiding internal debug/tool strings (never leaks "Вызов внутреннего инструмента").
 */
internal object ActivityStatus {
    private val KINDS = setOf("search", "browse", "mail", "ssh", "api", "chart", "think", "plan", "file", "check", "work", "prepare")
    private val TAGGED = Regex("^\\[([a-z]+)]\\s*(.*)$", RegexOption.IGNORE_CASE)
    private val PREFIX = Regex("^(Computer|Оркестратор|Пилот|Дирижёр):\\s*", RegexOption.IGNORE_CASE)
    private val SPLIT_TAGS = Regex("(?=\\[\\w+])")
    private val TOOL_NAME = Regex("\\b(?:swarm|workspace|python|pip|web|browse|load|mcp|product)_[a-z_]+\\b", RegexOption.IGNORE_CASE)
    private val SNAKE_CASE = Regex("\\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?=\\s|\\(|:|\$)", RegexOption.IGNORE_CASE)
    private val BROWSE_HOST = Regex("^\\[browse]\\s+([a-z0-9.-]{3,253})$", RegexOption.IGNORE_CASE)
    private val VALID_DOMAIN = Regex("^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$")
    private val PRIVATE_TLD = Regex("\\.(?:internal|local|localhost|lan|home|test|invalid|corp|onion)$")

    private val TOOL_LABELS = mapOf(
        "swarm_read" to "Сверяю промежуточные результаты",
        "swarm_publish" to "Передаю результаты для дальнейшей работы",
        "swarm_send" to "Согласовываю детали выполнения задачи",
        "workspace_read" to "Читаю материалы задачи",
        "workspace_write" to "Сохраняю рабочий файл",
        "workspace_edit" to "Вношу изменения в файл",
        "workspace_ls" to "Смотрю доступные файлы задачи",
        "workspace_glob" to "Ищу файлы по заданию",
        "workspace_grep" to "Ищу нужные сведения в файлах",
        "python_run" to "Обрабатываю данные для задачи",
        "pip_install" to "Подготавливаю инструменты для задачи",
        "web_search" to "Ищу информацию в интернете",
        "browse_page" to "Читаю страницу",
        "load_skill" to "Изучаю инструкции по выполнению задачи",
        "mcp_call" to "Выполняю действие в подключённом сервисе",
        "product_lifecycle" to "Работаю над проектом"
    )

    private fun isInternalNoise(line: String): Boolean {
        val low = line.lowercase()
        return low.startsWith("вызов внутреннего инструмента") ||
            low.contains("служебные подробности") ||
            Regex("^раунд\\s+\\d+", RegexOption.IGNORE_CASE).containsMatchIn(line) ||
            Regex("^выбрана оптимальная модель(?:\\s*·|\\s*\$)", RegexOption.IGNORE_CASE).containsMatchIn(line) ||
            line in setOf("Computer", "Оркестратор", "Пилот", "Печатает…", "На связи", "Отправляем…", "Готовим ответ…", "Готовим ответ...")
    }

    private fun legacyActivity(raw: String): String {
        val text = raw.trim()
        TOOL_NAME.find(text)?.value?.lowercase()?.let { tool ->
            return TOOL_LABELS[tool] ?: "Выполняю действие по задаче"
        }
        if (SNAKE_CASE.containsMatchIn(text)) return "Выполняю действие по задаче"
        return when {
            Regex("^Запускаю \\d+ сотрудников", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "Работаю над несколькими частями задачи параллельно"
            Regex("^Делаю:", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "Работаю над частью задачи"
            Regex("^Python\\b", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "Обрабатываю данные для задачи"
            Regex("^pip\\b|^Ставлю пакеты", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "Подготавливаю инструменты для задачи"
            Regex("^Смотрю скилы|^Скил\\b|^Загружаю скил", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "Изучаю инструкции по выполнению задачи"
            text.contains("песочниц", ignoreCase = true) -> "Работаю с файлами задачи"
            else -> text
        }
    }

    private fun inferKind(line: String): String {
        val t = line.lowercase()
        return when {
            Regex("ищу|поиск|search").containsMatchIn(t) -> "search"
            Regex("открываю|читаю|сайт|http").containsMatchIn(t) -> "browse"
            Regex("почт|письм|gmail").containsMatchIn(t) -> "mail"
            Regex("сервер|ssh|команд").containsMatchIn(t) -> "ssh"
            Regex("\\b(get|post|put|patch|delete)\\b|api").containsMatchIn(t) -> "api"
            Regex("график|chart").containsMatchIn(t) -> "chart"
            else -> "think"
        }
    }

    private fun capitalizeRu(text: String): String {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return "Готовлю ответ…"
        return trimmed.replaceFirstChar { it.uppercaseChar() }
    }

    private fun describe(kind: String, raw: String): ActivityStep {
        val text = raw.trim()
        if (kind in setOf("plan", "file", "check", "work", "prepare")) {
            val parts = text.split(" — ")
            val detail = parts.drop(1).joinToString(" — ").ifBlank { null }
            return ActivityStep(kind, capitalizeRu(parts[0]), detail)
        }
        return when (kind) {
            "search" -> if (Regex("^ищу", RegexOption.IGNORE_CASE).containsMatchIn(text)) ActivityStep(kind, capitalizeRu(text))
            else ActivityStep(kind, "Поиск в интернете", text.ifBlank { null })
            "browse" -> if (Regex("^(читаю|открываю)", RegexOption.IGNORE_CASE).containsMatchIn(text)) ActivityStep(kind, capitalizeRu(text))
            else ActivityStep(kind, "Читаю страницу", text.ifBlank { null })
            "ssh" -> ActivityStep(kind, "Выполняю действие на подключённом сервере")
            "api" -> ActivityStep(kind, "Обращаюсь к подключённому сервису")
            "chart" -> ActivityStep(kind, if (Regex("^строю", RegexOption.IGNORE_CASE).containsMatchIn(text)) capitalizeRu(text) else "Строю график")
            else -> ActivityStep(kind, capitalizeRu(text))
        }
    }

    fun parse(rawLines: List<String>): ActivitySnapshot {
        val steps = mutableListOf<ActivityStep>()
        val domains = LinkedHashSet<String>()

        for (rawLine in rawLines) {
            for (subLine in rawLine.split('\n')) {
                val clean = subLine.replace(PREFIX, "").trim()
                if (clean.isEmpty() || isInternalNoise(clean)) continue

                // Extract safe public domains from [browse] <host>
                BROWSE_HOST.matchEntire(clean)?.groupValues?.getOrNull(1)?.let { rawHost ->
                    SiteFavicons.normalizePublicDomain(rawHost)?.let { host ->
                        domains.remove(host)
                        domains.add(host)
                    }
                }
                // Also capture any public domains embedded in https://... URLs in search/status lines
                SiteFavicons.extractDomainsFromText(clean).forEach { host ->
                    domains.remove(host)
                    domains.add(host)
                }

                val chunks = clean.split(SPLIT_TAGS).map { it.trim() }.filter { it.isNotEmpty() }
                for (piece in chunks) {
                    if (isInternalNoise(piece)) continue
                    val tagged = TAGGED.matchEntire(piece)
                    if (tagged != null) {
                        val rawKind = tagged.groupValues[1].lowercase()
                        val mapped = legacyActivity(tagged.groupValues[2].trim())
                        if (mapped.isBlank() || isInternalNoise(mapped)) continue
                        val kind = if (rawKind in KINDS) rawKind else inferKind(mapped)
                        steps.add(describe(kind, mapped))
                    } else {
                        val stripped = piece.replace(Regex("^[✅❌⏳🔄▶⚡]\\s*"), "").trim()
                        if (stripped.isEmpty() || isInternalNoise(stripped)) continue
                        val mapped = legacyActivity(stripped)
                        if (mapped.isBlank() || isInternalNoise(mapped)) continue
                        steps.add(describe(inferKind(mapped), mapped))
                    }
                }
            }
        }

        val cappedSteps = steps.takeLast(12)
        val lastTitle = cappedSteps.lastOrNull()?.title
        val currentTitle = when {
            lastTitle.isNullOrBlank() -> "Готовлю ответ…"
            Regex("^думаю[.…]*$", RegexOption.IGNORE_CASE).matches(lastTitle) -> "Готовлю ответ…"
            else -> lastTitle
        }
        return ActivitySnapshot(currentTitle, cappedSteps, domains.toList().takeLast(4))
    }
}
