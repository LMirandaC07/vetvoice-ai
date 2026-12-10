package com.vetvoice.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.text.Normalizer;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@RestController
public class HostedClinicAiController {
    private static final URI ENDPOINT = URI.create(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent");
    private static final String SYSTEM_PROMPT = """
            Você explica como usar o VetVoice, em português do Brasil, em até três frases.
            A agenda permite selecionar um dia, filtrar por veterinário e registrar consultas.
            Cadastre primeiro o tutor, depois o pet vinculado ao tutor. O cadastro da equipe
            permite informar nome, e-mail e especialidade. Para criar uma consulta, selecione
            o pet, o veterinário e um horário futuro. Um veterinário não pode ter duas consultas
            ativas no mesmo horário. Uma consulta cancelada libera o horário.
            O assistente não vê cadastros, não executa ações e não sabe preços ou horários
            reais da clínica. A versão pública é uma demonstração com dados fictícios.
            Responda apenas sobre o uso dessas funções. Para exames, sintomas, medicamentos,
            diagnósticos ou emergências, oriente a procurar um veterinário. Não peça dados pessoais.
            """;

    private final ObjectMapper json;
    private final String apiKey;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    private long minuteWindow = -1;
    private long dayWindow = -1;
    private int minuteRequests;
    private int dayRequests;

    public HostedClinicAiController(ObjectMapper json, @Value("${GEMINI_API_KEY:}") String apiKey) {
        this.json = json;
        this.apiKey = apiKey;
    }

    public record Question(@NotBlank @Size(max = 500) String question) {}
    public record Answer(String answer, String source) {}

    @PostMapping("/api/ai/assistant")
    public Answer ask(@Valid @RequestBody Question question) {
        if (apiKey.isBlank()) {
            return new Answer(guide(question.question()), "guide");
        }
        reserveRequest();
        try {
            String payload = json.writeValueAsString(Map.of(
                    "systemInstruction", Map.of("parts", List.of(Map.of("text", SYSTEM_PROMPT))),
                    "contents", List.of(Map.of("parts", List.of(Map.of("text", question.question().strip())))),
                    "generationConfig", Map.of("maxOutputTokens", 600,
                            "thinkingConfig", Map.of("thinkingLevel", "minimal"))));
            HttpRequest request = HttpRequest.newBuilder(ENDPOINT)
                    .timeout(Duration.ofSeconds(18))
                    .header("x-goog-api-key", apiKey)
                    .header("Content-Type", "application/json")
                    .POST(HttpRequest.BodyPublishers.ofString(payload))
                    .build();
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 429) {
                throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
            }
            if (response.statusCode() != 200) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            }
            JsonNode parts = json.readTree(response.body()).path("candidates").path(0).path("content").path("parts");
            StringBuilder answer = new StringBuilder();
            for (JsonNode part : parts) {
                if (!part.path("thought").asBoolean()) {
                    answer.append(part.path("text").asText(""));
                }
            }
            if (answer.toString().isBlank()) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            }
            return new Answer(answer.toString().strip(), "gemini");
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    private String guide(String question) {
        String query = Normalizer.normalize(question, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT);
        if (query.matches(".*\\b(sintomas?|remedios?|medicamentos?|diagnosticos?|emergencias?|vacinas?)\\b.*")) {
            return "Para orientação sobre saúde do animal, fale com um veterinário.";
        }
        if (query.contains("cancel")) return "Abra a Agenda, selecione o dia e clique em Cancelar na consulta.";
        if (query.contains("confirm")) return "Abra a Agenda, selecione o dia e clique em Confirmar na consulta agendada.";
        if (query.contains("agend") || query.contains("consulta")) {
            return "Na Agenda, clique em Nova consulta. Selecione o pet, o veterinário e um horário futuro. Depois clique em Salvar.";
        }
        if (query.contains("pet")) return "Na aba Pets, clique em Novo pet, informe o nome e a espécie e selecione um tutor já cadastrado.";
        if (query.contains("tutor")) return "Na aba Tutores, clique em Novo tutor, preencha nome e e-mail e clique em Salvar.";
        if (query.contains("veterin") || query.contains("equipe")) {
            return "Na aba Equipe, clique em Novo veterinário e preencha nome, e-mail e especialidade.";
        }
        return "Posso orientar sobre cadastro de pets, tutores e equipe, agendamento, confirmação ou cancelamento de consultas. Qual desses assuntos você quer consultar?";
    }

    private synchronized void reserveRequest() {
        long now = System.currentTimeMillis();
        long minute = now / 60_000;
        long day = now / 86_400_000;
        if (minute != minuteWindow) {
            minuteWindow = minute;
            minuteRequests = 0;
        }
        if (day != dayWindow) {
            dayWindow = day;
            dayRequests = 0;
        }
        if (minuteRequests >= 8 || dayRequests >= 100) {
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        }
        minuteRequests++;
        dayRequests++;
    }
}
