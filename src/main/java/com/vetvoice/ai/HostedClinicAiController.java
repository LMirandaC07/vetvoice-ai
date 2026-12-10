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
import java.time.Duration;
import java.util.List;
import java.util.Map;

@RestController
public class HostedClinicAiController {
    private static final URI ENDPOINT = URI.create("https://api.groq.com/openai/v1/chat/completions");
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

    public HostedClinicAiController(ObjectMapper json, @Value("${GROQ_API_KEY:}") String apiKey) {
        this.json = json;
        this.apiKey = apiKey;
    }

    public record Question(@NotBlank @Size(max = 500) String question) {}
    public record Answer(String answer) {}

    @PostMapping("/api/ai/assistant")
    public Answer ask(@Valid @RequestBody Question question) {
        if (apiKey.isBlank()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
        reserveRequest();
        try {
            String payload = json.writeValueAsString(Map.of(
                    "model", "openai/gpt-oss-20b",
                    "reasoning_effort", "low",
                    "max_completion_tokens", 350,
                    "messages", List.of(
                            Map.of("role", "system", "content", SYSTEM_PROMPT),
                            Map.of("role", "user", "content", question.question().strip()))));
            HttpRequest request = HttpRequest.newBuilder(ENDPOINT)
                    .timeout(Duration.ofSeconds(18))
                    .header("Authorization", "Bearer " + apiKey)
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
            JsonNode message = json.readTree(response.body()).path("choices").path(0).path("message");
            String answer = message.path("content").asText("").strip();
            if (answer.isEmpty()) {
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
            }
            return new Answer(answer);
        } catch (IOException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE);
        }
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
