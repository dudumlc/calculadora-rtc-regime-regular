package br.gov.serpro.rtc;

import java.io.IOException;
import java.net.ServerSocket;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * Ajustes usados apenas quando a aplicação roda pelo executável do Windows
 * gerado com jpackage (a propriedade "jpackage.app-path" só existe nesse caso).
 * Fora do executável, nada aqui é executado.
 */
final class ModoDesktop {

    static final String PORTA_PADRAO = "18080";

    private ModoDesktop() {
    }

    static boolean ativo() {
        return System.getProperty("jpackage.app-path") != null;
    }

    /**
     * Define perfil, porta e caminho absoluto do banco ao lado do .exe.
     * @return false se a calculadora já estiver aberta (porta ocupada).
     */
    static boolean preparar() {
        Path pasta = Path.of(System.getProperty("jpackage.app-path")).toAbsolutePath().getParent();
        Path banco = pasta.resolve("calculadora").resolve("db").resolve("calculadora-pro.db");

        definirSeAusente("spring.profiles.active", "offline");
        definirSeAusente("server.port", PORTA_PADRAO);
        // acessível só neste computador
        definirSeAusente("server.address", "127.0.0.1");
        if (Files.exists(banco)) {
            String caminho = banco.toString().replace('\\', '/');
            definirSeAusente("spring.datasource.url",
                    "jdbc:sqlite:" + caminho + "?date_class=TEXT&date_string_format=yyyy-MM-dd");
        } else {
            System.err.println("ATENCAO: banco nao encontrado em " + banco);
        }

        int porta = Integer.parseInt(System.getProperty("server.port"));
        if (!portaLivre(porta)) {
            System.out.println("A calculadora ja esta aberta. Abrindo o navegador...");
            abrirNavegador();
            return false;
        }
        System.out.println("Iniciando a Calculadora RTC (pode levar alguns segundos)...");
        return true;
    }

    static void aoIniciar() {
        System.out.println();
        System.out.println("Calculadora pronta em " + url());
        System.out.println("Mantenha esta janela aberta enquanto usar. Para encerrar, feche esta janela.");
        abrirNavegador();
    }

    static String url() {
        return "http://localhost:" + System.getProperty("server.port", PORTA_PADRAO) + "/api/index.html";
    }

    static void abrirNavegador() {
        try {
            if (System.getProperty("os.name", "").toLowerCase().contains("win")) {
                new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", url()).start();
            } else if (java.awt.Desktop.isDesktopSupported()) {
                java.awt.Desktop.getDesktop().browse(java.net.URI.create(url()));
            }
        } catch (Exception e) {
            System.out.println("Abra no navegador: " + url());
        }
    }

    private static void definirSeAusente(String chave, String valor) {
        if (System.getProperty(chave) == null) {
            System.setProperty(chave, valor);
        }
    }

    private static boolean portaLivre(int porta) {
        try (ServerSocket s = new ServerSocket(porta)) {
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}
